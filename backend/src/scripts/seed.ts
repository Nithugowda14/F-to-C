import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from '../config/database';
import { logger } from '../config/logger';
import { User } from '../models/User';
import { Category } from '../models/Category';
import { Product } from '../models/Product';
import { Farmer } from '../models/Farmer';
import { DeliverySlot } from '../models/DeliverySlot';
import { Banner } from '../models/Banner';
import { Coupon } from '../models/Coupon';
import { BusinessSetting } from '../models/BusinessSetting';
import { InventoryBatch } from '../models/InventoryBatch';
import { encryptSensitiveField, maskAccountNumber } from '../utils/crypto';

interface SeedFile {
  categories: Array<{
    slug: string;
    name: string;
    description: string;
    sortOrder: number;
    imageUrl: string;
    imageStatus: 'verified' | 'needs_review';
    imageAttribution: string;
  }>;
  products: Array<{
    sku: string;
    name: string;
    kannadaName: string;
    slug: string;
    categorySlug: string;
    description: string;
    unit: 'kg' | 'g' | 'bunch' | 'piece' | 'pack';
    unitStep: number;
    variants: Array<{ label: string; multiplier: number }>;
    purchasePrice: number;
    mrp: number;
    sellingPrice: number;
    availableStock: number;
    lowStockThreshold: number;
    originFarm: string;
    isOrganic: boolean;
    isSeasonal: boolean;
    isFeatured: boolean;
    isBestSeller: boolean;
    shelfLifeDays: number;
    tags: string[];
    imageUrl: string;
    imageStatus: 'verified' | 'needs_review';
    imageAttribution: string;
  }>;
}

const FULL_HD_FALLBACK_IMAGE =
  'https://upload.wikimedia.org/wikipedia/commons/thumb/2/24/Marketvegetables.jpg/1920px-Marketvegetables.jpg';

function toFullHdImage(url?: string): string {
  const candidate = url?.trim() || FULL_HD_FALLBACK_IMAGE;
  return candidate.includes('/960px-')
    ? candidate.replace('/960px-', '/1920px-')
    : candidate;
}

function resolveProductImage(
  product: SeedFile['products'][number],
  categories: SeedFile['categories'],
): string {
  const categoryImage = categories.find((category) => category.slug === product.categorySlug)?.imageUrl;
  return toFullHdImage(product.imageUrl || categoryImage);
}

async function seed() {
  await connectDatabase();

  // Credentials come from env vars during production provisioning (never hardcoded in frontend).
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || '';
  if (!adminEmail || !adminPassword) {
    throw new Error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in environment before running seed.');
  }

  const adminHash = await bcrypt.hash(adminPassword, 12);
  await User.findOneAndUpdate(
    { email: adminEmail },
    {
      $setOnInsert: {
        name: process.env.SEED_ADMIN_NAME || 'Super Admin',
        email: adminEmail,
        phone: process.env.SEED_ADMIN_PHONE || '+916376500280',
        passwordHash: adminHash,
        role: 'super_admin',
        isActive: true,
      },
    },
    { upsert: true, new: true },
  );

  await BusinessSetting.findOneAndUpdate(
    { key: 'global' },
    {
      $setOnInsert: {
        key: 'global',
        businessName: 'FarmFresh Direct',
        supportPhone: '+91 6376500280',
        supportEmail: 'support@xtromate.com',
        currency: 'INR',
        codEnabled: true,
        codMaxOrderAmount: 2000,
        onlinePaymentEnabled: true,
        deliveryFee: 29,
        freeDeliveryThreshold: 299,
        minOrderAmount: 99,
        cancellationWindowMinutes: 30,
        serviceablePincodes: [],
      },
    },
    { upsert: true },
  );

  const slotDefs = [
    { label: 'Early Morning', startTime: '06:00', endTime: '09:00', maxOrders: 150, sortOrder: 1 },
    { label: 'Mid Morning', startTime: '09:00', endTime: '12:00', maxOrders: 150, sortOrder: 2 },
    { label: 'Evening Fresh', startTime: '16:00', endTime: '19:00', maxOrders: 200, sortOrder: 3 },
    { label: 'Night Drop', startTime: '19:00', endTime: '21:30', maxOrders: 120, sortOrder: 4 },
  ];
  for (const s of slotDefs) {
    await DeliverySlot.findOneAndUpdate({ label: s.label }, { $setOnInsert: s }, { upsert: true });
  }

  const farmers = [
    {
      farmerCode: 'FRM-RAJ-001',
      name: 'Mahendra Singh Rathore',
      phone: '+919829011111',
      farmName: 'Rathore Green Acres',
      location: { village: 'Osian', district: 'Jodhpur', state: 'Rajasthan', pincode: '342303' },
      farmSizeAcres: 18,
      cropsAvailable: ['Tomato', 'Onion', 'Spinach', 'Green Chilli'],
      paymentDetails: {
        accountHolderName: 'Mahendra Singh Rathore',
        bankName: 'State Bank of India',
        ifscCode: 'SBIN0001234',
        accountNumberEncrypted: encryptSensitiveField('123456789012'),
        accountNumberMasked: maskAccountNumber('123456789012'),
      },
      status: 'active',
    },
    {
      farmerCode: 'FRM-KAR-002',
      name: 'Basavaraj Gowda',
      phone: '+919845022222',
      farmName: 'Sunbeam Partner Farms',
      location: { village: 'Kolar', district: 'Kolar', state: 'Karnataka', pincode: '563101' },
      farmSizeAcres: 24,
      cropsAvailable: ['Carrot', 'Potato', 'Beans', 'Cabbage', 'Tomato'],
      paymentDetails: {
        accountHolderName: 'Basavaraj Gowda',
        bankName: 'Canara Bank',
        ifscCode: 'CNRB0004321',
        accountNumberEncrypted: encryptSensitiveField('987654321098'),
        accountNumberMasked: maskAccountNumber('987654321098'),
      },
      status: 'active',
    },
  ];
  const farmerDocs = [];
  for (const f of farmers) {
    farmerDocs.push(await Farmer.findOneAndUpdate({ farmerCode: f.farmerCode }, { $setOnInsert: f }, { upsert: true, new: true }));
  }

  // Load 12 categories & 96 products with Kannada names and verified photo URLs
  const seedFilePath = path.join(__dirname, '..', 'data', 'catalog-seed.json');
  const seedData = JSON.parse(fs.readFileSync(seedFilePath, 'utf-8')) as SeedFile;

  const catMap = new Map<string, string>();
  for (const c of seedData.categories) {
    const doc = await Category.findOneAndUpdate(
      { slug: c.slug },
      {
        $set: {
          name: c.name,
          description: c.description,
          sortOrder: c.sortOrder,
          imageUrl: toFullHdImage(c.imageUrl),
          imageStatus: c.imageStatus,
          imageAttribution: c.imageAttribution,
          isActive: true,
        },
      },
      { upsert: true, new: true },
    );
    catMap.set(c.slug, String(doc._id));
  }

  for (let i = 0; i < seedData.products.length; i++) {
    const p = seedData.products[i];
    const prod = await Product.findOneAndUpdate(
      { sku: p.sku },
      {
        $set: {
          name: p.name,
          kannadaName: p.kannadaName,
          slug: p.slug,
          categoryId: catMap.get(p.categorySlug),
          description: p.description,
          unit: p.unit,
          unitStep: p.unitStep,
          variants: p.variants,
          purchasePrice: p.purchasePrice,
          mrp: p.mrp,
          sellingPrice: p.sellingPrice,
          images: [resolveProductImage(p, seedData.categories)],
          imageStatus: p.imageStatus,
          imageAttribution: p.imageAttribution,
          originFarm: p.originFarm,
          isOrganic: p.isOrganic,
          isSeasonal: p.isSeasonal,
          isFeatured: p.isFeatured,
          isBestSeller: p.isBestSeller,
          shelfLifeDays: p.shelfLifeDays,
          tags: p.tags,
        },
        $setOnInsert: {
          minOrderQty: 0.25,
          maxOrderQty: 20,
          taxPercent: 0,
          availableStock: p.availableStock,
          lowStockThreshold: p.lowStockThreshold,
          isActive: true,
        },
      },
      { upsert: true, new: true },
    );

    await InventoryBatch.findOneAndUpdate(
      { batchCode: `BAT-SEED-${String(i + 1).padStart(3, '0')}` },
      {
        $setOnInsert: {
          batchCode: `BAT-SEED-${String(i + 1).padStart(3, '0')}`,
          productId: prod._id,
          farmerId: farmerDocs[i % farmerDocs.length]._id,
          initialQty: p.availableStock,
          remainingQty: p.availableStock,
          unitCost: p.purchasePrice,
          harvestDate: new Date(),
          receivedAt: new Date(),
          expiresAt: new Date(Date.now() + p.shelfLifeDays * 86400000),
          grade: 'A',
          status: 'active',
        },
      },
      { upsert: true },
    );
  }

  await Banner.findOneAndUpdate(
    { title: 'Morning Harvest — 20% Off' },
    {
      $setOnInsert: {
        title: 'Morning Harvest — 20% Off',
        subtitle: 'Farm-direct vegetables harvested within 6 hours of delivery. Code: FRESH20',
        imageUrl: seedData.categories[0]?.imageUrl || '',
        ctaText: 'Shop Fresh',
        targetType: 'coupon',
        targetValue: 'FRESH20',
        sortOrder: 1,
        isActive: true,
      },
    },
    { upsert: true },
  );

  await Coupon.findOneAndUpdate(
    { code: 'FRESH20' },
    {
      $setOnInsert: {
        code: 'FRESH20',
        description: '20% off on your farm-fresh basket up to ₹100',
        discountType: 'percent',
        discountValue: 20,
        minOrderAmount: 199,
        maxDiscountAmount: 100,
        usageLimit: 50000,
        perUserLimit: 3,
        startsAt: new Date(Date.now() - 86400000),
        endsAt: new Date(Date.now() + 365 * 86400000),
        isActive: true,
      },
    },
    { upsert: true },
  );

  logger.info(
    { adminEmail, categories: seedData.categories.length, products: seedData.products.length },
    'Seed complete',
  );
  await disconnectDatabase();
}

seed().catch((err) => {
  logger.error({ err }, 'Seed failed');
  process.exit(1);
});
