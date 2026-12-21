import 'package:flutter_test/flutter_test.dart';
import 'package:farmfresh_customer/models/models.dart';

void main() {
  test('ProductItem parses JSON safely', () {
    final p = ProductItem.fromJson({
      '_id': '660000000000000000000001',
      'sku': 'VEG-TOM-01',
      'name': 'Desi Tomato',
      'unit': 'kg',
      'unitStep': 0.5,
      'sellingPrice': 36,
      'mrp': 45,
      'availableStock': 120,
      'stockStatus': 'in_stock',
      'isOrganic': true,
      'isFeatured': true,
      'images': [],
    });
    expect(p.name, 'Desi Tomato');
    expect(p.sellingPrice, 36.0);
    expect(p.isOrganic, true);
  });

  test('OrderSummary parses nested pricing/payment/slot fields', () {
    final o = OrderSummary.fromJson({
      '_id': 'ord1',
      'orderNumber': 'FF-261220-ABC123',
      'invoiceNumber': 'INV-261220-XYZ789',
      'status': 'confirmed',
      'pricing': {'grandTotal': 249.5},
      'payment': {'method': 'cod', 'status': 'pending'},
      'deliverySlot': {'label': 'Morning', 'date': '2026-12-21'},
      'items': [],
      'statusHistory': [
        {'status': 'confirmed', 'note': 'Order confirmed', 'at': '2026-12-21T10:00:00Z'},
      ],
    });
    expect(o.orderNumber, 'FF-261220-ABC123');
    expect(o.grandTotal, 249.5);
    expect(o.paymentMethod, 'cod');
    expect(o.statusHistory.single.status, 'confirmed');
    expect(o.statusHistory.single.note, 'Order confirmed');
  });
}
