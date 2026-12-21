import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { User } from '../src/models/User';
import { Category } from '../src/models/Category';
import { Product } from '../src/models/Product';
import { DeliverySlot } from '../src/models/DeliverySlot';
import { BusinessSetting } from '../src/models/BusinessSetting';
import { Coupon } from '../src/models/Coupon';

const TEST_MONGO_URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/farmfresh_test';
const app = createApp();

let dbConnected = false;

beforeAll(async () => {
  try {
    await mongoose.connect(TEST_MONGO_URI, { serverSelectionTimeoutMS: 3000 });
    dbConnected = true;
    await mongoose.connection.dropDatabase();
  } catch {
    dbConnected = false;
  }
});

afterAll(async () => {
  if (dbConnected) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

describe('API Health & Auth Smoke', () => {
  it('returns healthy status from GET /health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('rejects unauthenticated requests to protected endpoints', async () => {
    const res = await request(app).get('/api/v1/cart');
    expect(res.status).toBe(401);
    const adminRes = await request(app).get('/api/v1/admin/dashboard');
    expect(adminRes.status).toBe(401);
  });
});

describe('End-to-End Farm-to-Consumer Flow (requires MongoDB)', () => {
  const skipIfNoDb = () => (!dbConnected ? true : false);

  it('runs complete procurement -> receiving -> catalog -> cart -> checkout -> fulfillment -> delivery -> report lifecycle', async () => {
    if (skipIfNoDb()) {
      console.warn('Skipping DB integration test: MongoDB is not reachable at', TEST_MONGO_URI);
      return;
    }

    // Setup admin, rider, settings, category, product, slot, coupon
    const passHash = await bcrypt.hash('StrongPass@123', 10);
    await User.create({
      name: 'Test Admin',
      email: 'admin@test.local',
      passwordHash: passHash,
      role: 'super_admin',
      isActive: true,
    });
    const rider = await User.create({
      name: 'Test Rider',
      email: 'rider@test.local',
      phone: '+919999900001',
      passwordHash: passHash,
      role: 'rider',
      isActive: true,
    });
    await BusinessSetting.create({
      key: 'global',
      codEnabled: true,
      codMaxOrderAmount: 2000,
      deliveryFee: 29,
      freeDeliveryThreshold: 299,
      minOrderAmount: 50,
    });
    const slot = await DeliverySlot.create({ label: 'Morning', startTime: '06:00', endTime: '09:00', maxOrders: 50 });
    const cat = await Category.create({ name: 'Leafy Greens', slug: 'leafy-greens' });
    const product = await Product.create({
      sku: 'TEST-TOM-1',
      name: 'Test Tomato',
      slug: 'test-tomato',
      categoryId: cat._id,
      unit: 'kg',
      purchasePrice: 20,
      mrp: 50,
      sellingPrice: 40,
      availableStock: 0,
    });
    await Coupon.create({
      code: 'SAVE10',
      description: '10% off',
      discountType: 'percent',
      discountValue: 10,
      minOrderAmount: 50,
      startsAt: new Date(Date.now() - 3600000),
      endsAt: new Date(Date.now() + 86400000),
    });

    // 1. Admin login
    const adminLogin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ email: 'admin@test.local', password: 'StrongPass@123' });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.data.accessToken as string;

    // 2. Register farmer
    const farmerRes = await request(app)
      .post('/api/v1/farmers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Ramesh Farmer',
        phone: '+919829000111',
        farmName: 'Ramesh Farms',
        location: { village: 'Osian', district: 'Jodhpur', state: 'Rajasthan', pincode: '342303' },
        cropsAvailable: ['Tomato'],
        paymentDetails: { accountNumber: '123456789012', ifscCode: 'SBIN0001234' },
      });
    expect(farmerRes.status).toBe(201);
    expect(farmerRes.body.data.paymentDetails.accountNumberMasked).toBe('********9012');
    const farmerId = farmerRes.body.data._id;

    // 3. Create procurement PO
    const poRes = await request(app)
      .post('/api/v1/farmers/procurements')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        farmerId,
        harvestDate: '2026-12-20',
        procurementDate: '2026-12-20',
        items: [{ productId: String(product._id), orderedQty: 50, purchasePricePerUnit: 22 }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.data._id;

    // 4. QC Receive & Inspect (45 accepted, 5 wastage)
    const qcRes = await request(app)
      .post(`/api/v1/farmers/procurements/${poId}/receive-inspect`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        items: [
          { productId: String(product._id), receivedQty: 50, acceptedQty: 45, rejectedQty: 5, grade: 'A', freshnessScore: 9 },
        ],
      });
    expect(qcRes.status).toBe(201);
    expect(qcRes.body.data.batches).toHaveLength(1);

    // 5. Customer OTP Login
    const otpReq = await request(app).post('/api/v1/auth/otp/request').send({ phone: '+919876543210' });
    expect(otpReq.status).toBe(200);
    const devOtp = otpReq.body.data.devOtp as string;

    const otpVerify = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ phone: '+919876543210', otp: devOtp, name: 'Anjali', privacyAccepted: true });
    expect(otpVerify.status).toBe(200);
    const customerToken = otpVerify.body.data.accessToken as string;

    // Ensure RBAC blocks customer from admin endpoint
    const forbidden = await request(app)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbidden.status).toBe(403);

    // 6. Add address & cart & coupon
    const addrRes = await request(app)
      .post('/api/v1/auth/me/addresses')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        label: 'Home',
        recipientName: 'Anjali',
        phone: '+919876543210',
        line1: '12 Chopasani Road',
        city: 'Jodhpur',
        state: 'Rajasthan',
        pincode: '342008',
      });
    expect(addrRes.status).toBe(201);
    const addressId = addrRes.body.data[0]._id;

    await request(app)
      .put('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ productId: String(product._id), quantity: 5 });

    const couponRes = await request(app)
      .post('/api/v1/cart/coupon')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ code: 'SAVE10' });
    expect(couponRes.status).toBe(200);
    expect(couponRes.body.data.pricing.discount).toBe(20);

    // 7. Checkout (COD)
    const today = new Date().toISOString().slice(0, 10);
    const orderRes = await request(app)
      .post('/api/v1/orders/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressId,
        slotId: String(slot._id),
        deliveryDate: today,
        paymentMethod: 'cod',
        idempotencyKey: 'idem-test-0001',
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order._id;

    // 8. Verify FEFO stock deducted (45 - 5 = 40)
    const prodAfter = await Product.findById(product._id).lean();
    expect(prodAfter?.availableStock).toBe(40);

    // 9. Fulfillment pick -> pack -> verify -> assign rider -> deliver
    await request(app)
      .post(`/api/v1/inventory/fulfillment/${orderId}/start-picking`)
      .set('Authorization', `Bearer ${adminToken}`);
    const packRes = await request(app)
      .post(`/api/v1/inventory/fulfillment/${orderId}/pack-verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bagCount: 1 });
    expect(packRes.body.data.status).toBe('ready_for_delivery');

    const assignRes = await request(app)
      .post(`/api/v1/delivery/orders/${orderId}/assign-rider`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ riderId: String(rider._id) });
    expect(assignRes.body.data.status).toBe('assigned');

    await request(app)
      .post(`/api/v1/delivery/rider/orders/${orderId}/pickup`)
      .set('Authorization', `Bearer ${adminToken}`);
    const deliverRes = await request(app)
      .post(`/api/v1/delivery/rider/orders/${orderId}/deliver`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ codCollected: true });
    expect(deliverRes.body.data.status).toBe('delivered');
    expect(deliverRes.body.data.payment.status).toBe('paid');

    // 10. CSV report export
    const csvRes = await request(app)
      .get('/api/v1/admin/reports/sales?format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
  });
});
