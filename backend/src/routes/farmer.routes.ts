import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Farmer } from '../models/Farmer';
import { Procurement } from '../models/Procurement';
import { QualityInspection } from '../models/QualityInspection';
import { InventoryBatch } from '../models/InventoryBatch';
import { Product } from '../models/Product';
import { StockAdjustment } from '../models/StockAdjustment';
import { authenticate, requirePermission } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../middleware/errorHandler';
import { runInTransaction } from '../config/database';
import { cacheDeletePrefix } from '../config/redis';
import { encryptSensitiveField, generateOrderNumber, maskAccountNumber } from '../utils/crypto';
import { buildPaginationMeta, parsePagination } from '../utils/pagination';
import { recordAudit } from '../services/audit.service';
import { Errors } from '../utils/errors';

export const farmerRouter = Router();

farmerRouter.use(authenticate);

// ==========================================
// Module 6: Farmer Management
// ==========================================

farmerRouter.get(
  '/',
  requirePermission('farmers:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 20, 100);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const escaped = req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { farmName: { $regex: escaped, $options: 'i' } },
        { farmerCode: { $regex: escaped, $options: 'i' } },
        { 'location.district': { $regex: escaped, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      Farmer.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Farmer.countDocuments(filter),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(page, limit, total) });
  }),
);

farmerRouter.get(
  '/:id',
  requirePermission('farmers:read'),
  asyncHandler(async (req, res) => {
    const [farmer, history] = await Promise.all([
      Farmer.findById(req.params.id).lean(),
      Procurement.find({ farmerId: req.params.id }).sort({ procurementDate: -1 }).limit(30).lean(),
    ]);
    if (!farmer) throw Errors.notFound('Farmer not found');
    res.json({ success: true, data: { farmer, procurementHistory: history } });
  }),
);

const farmerCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\+?[1-9]\d{9,14}$/),
  email: z.string().email().optional(),
  farmName: z.string().trim().min(2).max(140),
  location: z.object({
    village: z.string().trim().min(2),
    district: z.string().trim().min(2),
    state: z.string().trim().min(2),
    pincode: z.string().trim().regex(/^\d{6}$/),
    coordinates: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      })
      .optional(),
  }),
  farmSizeAcres: z.number().min(0).optional(),
  cropsAvailable: z.array(z.string().trim()).default([]),
  paymentDetails: z
    .object({
      accountHolderName: z.string().trim().optional(),
      bankName: z.string().trim().optional(),
      ifscCode: z.string().trim().optional(),
      accountNumber: z.string().trim().optional(),
      upiId: z.string().trim().optional(),
    })
    .optional(),
  status: z.enum(['active', 'inactive', 'pending_verification', 'suspended']).default('active'),
  notes: z.string().max(500).optional(),
});

farmerRouter.post(
  '/',
  requirePermission('farmers:write'),
  validate({ body: farmerCreateSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof farmerCreateSchema>;
    const pd = body.paymentDetails;
    const farmer = await Farmer.create({
      farmerCode: generateOrderNumber('FRM'),
      name: body.name,
      phone: body.phone,
      email: body.email,
      farmName: body.farmName,
      location: body.location,
      farmSizeAcres: body.farmSizeAcres,
      cropsAvailable: body.cropsAvailable,
      paymentDetails: {
        accountHolderName: pd?.accountHolderName,
        bankName: pd?.bankName,
        ifscCode: pd?.ifscCode,
        accountNumberEncrypted: pd?.accountNumber ? encryptSensitiveField(pd.accountNumber) : undefined,
        accountNumberMasked: pd?.accountNumber ? maskAccountNumber(pd.accountNumber) : undefined,
        upiIdEncrypted: pd?.upiId ? encryptSensitiveField(pd.upiId) : undefined,
        upiIdMasked: pd?.upiId ? maskAccountNumber(pd.upiId) : undefined,
      },
      status: body.status,
      notes: body.notes,
    });
    await recordAudit({ req, action: 'farmer.created', resource: 'farmer', resourceId: String(farmer._id) });
    res.status(201).json({ success: true, data: farmer });
  }),
);

farmerRouter.patch(
  '/:id',
  requirePermission('farmers:write'),
  validate({ body: farmerCreateSchema.partial() }),
  asyncHandler(async (req, res) => {
    const farmer = await Farmer.findById(req.params.id);
    if (!farmer) throw Errors.notFound('Farmer not found');
    const body = req.body as Partial<z.infer<typeof farmerCreateSchema>>;

    if (body.name !== undefined) farmer.name = body.name;
    if (body.phone !== undefined) farmer.phone = body.phone;
    if (body.email !== undefined) farmer.email = body.email;
    if (body.farmName !== undefined) farmer.farmName = body.farmName;
    if (body.location !== undefined) farmer.location = body.location;
    if (body.farmSizeAcres !== undefined) farmer.farmSizeAcres = body.farmSizeAcres;
    if (body.cropsAvailable !== undefined) farmer.cropsAvailable = body.cropsAvailable;
    if (body.status !== undefined) farmer.status = body.status;
    if (body.notes !== undefined) farmer.notes = body.notes;
    if (body.paymentDetails) {
      const pd = body.paymentDetails;
      if (pd.accountHolderName !== undefined) farmer.paymentDetails.accountHolderName = pd.accountHolderName;
      if (pd.bankName !== undefined) farmer.paymentDetails.bankName = pd.bankName;
      if (pd.ifscCode !== undefined) farmer.paymentDetails.ifscCode = pd.ifscCode;
      if (pd.accountNumber) {
        farmer.paymentDetails.accountNumberEncrypted = encryptSensitiveField(pd.accountNumber);
        farmer.paymentDetails.accountNumberMasked = maskAccountNumber(pd.accountNumber);
      }
      if (pd.upiId) {
        farmer.paymentDetails.upiIdEncrypted = encryptSensitiveField(pd.upiId);
        farmer.paymentDetails.upiIdMasked = maskAccountNumber(pd.upiId);
      }
    }
    await farmer.save();
    await recordAudit({ req, action: 'farmer.updated', resource: 'farmer', resourceId: String(farmer._id) });
    res.json({ success: true, data: farmer });
  }),
);

// ==========================================
// Module 7: Procurement Management
// ==========================================

farmerRouter.get(
  '/procurements/list',
  requirePermission('procurement:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 20, 100);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    if (typeof req.query.paymentStatus === 'string' && req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
    if (typeof req.query.farmerId === 'string' && req.query.farmerId) filter.farmerId = req.query.farmerId;

    const [items, total] = await Promise.all([
      Procurement.find(filter)
        .populate('farmerId', 'name farmName farmerCode phone')
        .sort({ procurementDate: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Procurement.countDocuments(filter),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(page, limit, total) });
  }),
);

farmerRouter.post(
  '/procurements',
  requirePermission('procurement:write'),
  validate({
    body: z.object({
      farmerId: z.string().regex(/^[0-9a-fA-F]{24}$/),
      harvestDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
      procurementDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
      expectedArrivalDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
      transportNotes: z.string().max(500).optional(),
      items: z
        .array(
          z.object({
            productId: z.string().regex(/^[0-9a-fA-F]{24}$/),
            orderedQty: z.number().positive(),
            purchasePricePerUnit: z.number().min(0),
          }),
        )
        .min(1),
    }),
  }),
  asyncHandler(async (req, res) => {
    const farmer = await Farmer.findById(req.body.farmerId).lean();
    if (!farmer) throw Errors.notFound('Farmer not found');

    const productIds = req.body.items.map((i: { productId: string }) => i.productId);
    const products = await Product.find({ _id: { $in: productIds } }).lean();
    const productMap = new Map(products.map((p) => [String(p._id), p]));

    let totalEstimatedCost = 0;
    const lineItems = req.body.items.map((i: { productId: string; orderedQty: number; purchasePricePerUnit: number }) => {
      const prod = productMap.get(i.productId);
      if (!prod) throw Errors.badRequest(`Product ${i.productId} not found`);
      const lineTotal = Math.round(i.orderedQty * i.purchasePricePerUnit * 100) / 100;
      totalEstimatedCost += lineTotal;
      return {
        productId: prod._id,
        productName: prod.name,
        unit: prod.unit,
        orderedQty: i.orderedQty,
        receivedQty: 0,
        acceptedQty: 0,
        rejectedQty: 0,
        purchasePricePerUnit: i.purchasePricePerUnit,
        lineTotal,
      };
    });

    const po = await Procurement.create({
      purchaseOrderNumber: generateOrderNumber('PO'),
      farmerId: farmer._id,
      items: lineItems,
      harvestDate: new Date(req.body.harvestDate),
      procurementDate: new Date(req.body.procurementDate),
      expectedArrivalDate: req.body.expectedArrivalDate ? new Date(req.body.expectedArrivalDate) : undefined,
      transportNotes: req.body.transportNotes,
      totalEstimatedCost: Math.round(totalEstimatedCost * 100) / 100,
      createdBy: req.auth!.userId,
    });

    await Farmer.findByIdAndUpdate(farmer._id, { $inc: { totalProcurements: 1 } });
    await recordAudit({ req, action: 'procurement.created', resource: 'procurement', resourceId: String(po._id) });
    res.status(201).json({ success: true, data: po });
  }),
);

farmerRouter.patch(
  '/procurements/:id/status',
  requirePermission('procurement:write'),
  validate({
    body: z.object({
      status: z.enum(['ordered', 'in_transit', 'arrived', 'inspecting', 'received', 'partially_received', 'cancelled']),
    }),
  }),
  asyncHandler(async (req, res) => {
    const po = await Procurement.findByIdAndUpdate(req.params.id, { $set: { status: req.body.status } }, { new: true });
    if (!po) throw Errors.notFound('Procurement record not found');
    await recordAudit({ req, action: 'procurement.status_updated', resource: 'procurement', resourceId: String(po._id), metadata: req.body });
    res.json({ success: true, data: po });
  }),
);

farmerRouter.patch(
  '/procurements/:id/payment',
  requirePermission('procurement:write'),
  validate({
    body: z.object({
      paidAmount: z.number().min(0),
      paymentReference: z.string().trim().max(120).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const po = await Procurement.findById(req.params.id);
    if (!po) throw Errors.notFound('Procurement record not found');

    const prevPaid = po.paidAmount;
    const newPaid = Math.round(req.body.paidAmount * 100) / 100;
    const targetCost = po.totalPayableCost > 0 ? po.totalPayableCost : po.totalEstimatedCost;
    po.paidAmount = newPaid;
    po.paymentReference = req.body.paymentReference ?? po.paymentReference;
    po.paymentStatus = newPaid <= 0 ? 'pending' : newPaid >= targetCost ? 'paid' : 'partial';
    if (po.paymentStatus === 'paid') po.paidAt = new Date();
    await po.save();

    const delta = newPaid - prevPaid;
    if (delta !== 0) {
      await Farmer.findByIdAndUpdate(po.farmerId, { $inc: { totalPaidAmount: delta } });
    }
    await recordAudit({
      req,
      action: 'procurement.payment_updated',
      resource: 'procurement',
      resourceId: String(po._id),
      metadata: { paidAmount: newPaid, paymentStatus: po.paymentStatus },
    });
    res.json({ success: true, data: po });
  }),
);

// ==========================================
// Module 8: Quality & Receiving Management
// ==========================================

farmerRouter.get(
  '/quality/inspections',
  requirePermission('quality:read'),
  asyncHandler(async (req, res) => {
    const inspections = await QualityInspection.find()
      .populate('procurementId', 'purchaseOrderNumber')
      .populate('productId', 'name sku unit')
      .populate('batchId', 'batchCode expiresAt remainingQty')
      .sort({ inspectedAt: -1 })
      .limit(100)
      .lean();
    res.json({ success: true, data: inspections });
  }),
);

farmerRouter.post(
  '/procurements/:id/receive-inspect',
  requirePermission('quality:write'),
  validate({
    body: z.object({
      items: z
        .array(
          z.object({
            productId: z.string().regex(/^[0-9a-fA-F]{24}$/),
            receivedQty: z.number().min(0),
            acceptedQty: z.number().min(0),
            rejectedQty: z.number().min(0),
            grade: z.enum(['A', 'B', 'C', 'Rejected']).default('A'),
            freshnessScore: z.number().min(1).max(10).default(8),
            temperatureC: z.number().optional(),
            wastageReason: z.string().max(300).optional(),
            inspectionNotes: z.string().max(600).optional(),
            expiresInDays: z.number().int().min(1).max(90).optional(),
          }),
        )
        .min(1),
    }),
  }),
  asyncHandler(async (req, res) => {
    const poId = req.params.id;

    const result = await runInTransaction(async (session) => {
      const po = await Procurement.findById(poId).session(session ?? null);
      if (!po) throw Errors.notFound('Procurement order not found');
      if (po.status === 'cancelled') throw Errors.badRequest('Cannot receive a cancelled procurement order');

      const createdBatches = [];
      const createdInspections = [];
      let totalPayable = 0;

      for (const entry of req.body.items) {
        const line = po.items.find((i) => String(i.productId) === entry.productId);
        if (!line) throw Errors.badRequest(`Product ${entry.productId} is not part of this procurement`);
        if (Math.abs(entry.acceptedQty + entry.rejectedQty - entry.receivedQty) > 0.01) {
          throw Errors.badRequest(`Accepted + rejected must equal received quantity for ${line.productName}`);
        }

        const product = await Product.findById(entry.productId).session(session ?? null);
        if (!product) throw Errors.notFound(`Product ${entry.productId} not found`);

        line.receivedQty = entry.receivedQty;
        line.acceptedQty = entry.acceptedQty;
        line.rejectedQty = entry.rejectedQty;
        line.lineTotal = Math.round(entry.acceptedQty * line.purchasePricePerUnit * 100) / 100;
        totalPayable += line.lineTotal;

        let batchDoc = null;
        if (entry.acceptedQty > 0 && entry.grade !== 'Rejected') {
          const shelfDays = entry.expiresInDays ?? product.shelfLifeDays ?? 4;
          const expiresAt = new Date(Date.now() + shelfDays * 24 * 60 * 60 * 1000);
          const [batch] = await InventoryBatch.create(
            [
              {
                batchCode: generateOrderNumber('BAT'),
                productId: product._id,
                procurementId: po._id,
                farmerId: po.farmerId,
                initialQty: entry.acceptedQty,
                remainingQty: entry.acceptedQty,
                unitCost: line.purchasePricePerUnit,
                harvestDate: po.harvestDate,
                receivedAt: new Date(),
                expiresAt,
                grade: entry.grade,
                status: 'active',
              },
            ],
            { session: session ?? undefined },
          );
          batchDoc = batch;
          createdBatches.push(batch);

          product.availableStock = Math.round((product.availableStock + entry.acceptedQty) * 1000) / 1000;
          product.purchasePrice = line.purchasePricePerUnit;
          await product.save({ session: session ?? undefined });

          await StockAdjustment.create(
            [
              {
                productId: product._id,
                batchId: batch._id,
                type: 'receive',
                quantityDelta: entry.acceptedQty,
                reason: `Received from PO ${po.purchaseOrderNumber}`,
                costImpact: line.lineTotal,
                performedBy: req.auth!.userId,
              },
            ],
            { session: session ?? undefined },
          );
        }

        if (entry.rejectedQty > 0) {
          await StockAdjustment.create(
            [
              {
                productId: product._id,
                type: 'wastage',
                quantityDelta: -entry.rejectedQty,
                reason: entry.wastageReason || `Rejected during QC for PO ${po.purchaseOrderNumber}`,
                costImpact: Math.round(entry.rejectedQty * line.purchasePricePerUnit * 100) / 100,
                performedBy: req.auth!.userId,
              },
            ],
            { session: session ?? undefined },
          );
        }

        const [inspection] = await QualityInspection.create(
          [
            {
              procurementId: po._id,
              productId: product._id,
              batchId: batchDoc?._id,
              receivedQty: entry.receivedQty,
              acceptedQty: entry.acceptedQty,
              rejectedQty: entry.rejectedQty,
              wastageReason: entry.wastageReason,
              grade: entry.grade,
              freshnessScore: entry.freshnessScore,
              temperatureC: entry.temperatureC,
              inspectionNotes: entry.inspectionNotes,
              inspectedBy: req.auth!.userId,
              inspectedAt: new Date(),
            },
          ],
          { session: session ?? undefined },
        );
        createdInspections.push(inspection);
      }

      po.totalPayableCost = Math.round(totalPayable * 100) / 100;
      const allReceived = po.items.every((i) => i.receivedQty >= i.orderedQty * 0.99);
      po.status = allReceived ? 'received' : 'partially_received';
      await po.save({ session: session ?? undefined });

      return { procurement: po, batches: createdBatches, inspections: createdInspections };
    });

    await cacheDeletePrefix('catalog:products:');
    await recordAudit({
      req,
      action: 'quality.received_inspected',
      resource: 'procurement',
      resourceId: poId,
      metadata: { batchCount: result.batches.length },
    });
    res.status(201).json({ success: true, data: result });
  }),
);
