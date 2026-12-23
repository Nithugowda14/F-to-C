import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:uuid/uuid.dart';
import '../providers/auth_provider.dart';
import '../providers/shop_provider.dart';

class CartScreen extends StatefulWidget {
  const CartScreen({super.key});

  @override
  State<CartScreen> createState() => _CartScreenState();
}

class _CartScreenState extends State<CartScreen> {
  final _couponCtrl = TextEditingController();
  String? _selectedAddressId;
  String? _selectedSlotId;
  String _paymentMethod = 'cod';
  bool _placing = false;
  late String _deliveryDate;

  @override
  void initState() {
    super.initState();
    _deliveryDate = DateTime.now().add(const Duration(days: 1)).toIso8601String().substring(0, 10);
    Future.microtask(() {
      if (!mounted) return;
      context.read<ShopProvider>().loadSlots(_deliveryDate);
    });
  }

  @override
  void dispose() {
    _couponCtrl.dispose();
    super.dispose();
  }

  Future<void> _placeOrder() async {
    final auth = context.read<AuthProvider>();
    final shop = context.read<ShopProvider>();
    final addrId = _selectedAddressId ?? (auth.addresses.isNotEmpty ? auth.addresses.first.id : null);
    final slotId = _selectedSlotId ?? (shop.slots.isNotEmpty ? shop.slots.first.id : null);

    if (addrId == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Please add a delivery address in Account tab first.')));
      return;
    }
    if (slotId == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Please select a delivery slot.')));
      return;
    }

    setState(() => _placing = true);
    try {
      await shop.checkout(
        addressId: addrId,
        slotId: slotId,
        deliveryDate: _deliveryDate,
        paymentMethod: _paymentMethod,
        idempotencyKey: const Uuid().v4(),
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Order placed successfully!')));
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => _placing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final shop = context.watch<ShopProvider>();
    final auth = context.watch<AuthProvider>();
    final p = shop.pricing;

    return Scaffold(
      appBar: AppBar(title: const Text('Cart & Checkout', style: TextStyle(fontWeight: FontWeight.w800))),
      body: shop.cartItems.isEmpty
          ? const Center(child: Text('Your farm basket is empty. Add fresh produce!'))
          : ListView(
              padding: const EdgeInsets.all(14),
              children: [
                ...shop.cartItems.map(
                  (line) => Card(
                    margin: const EdgeInsets.only(bottom: 10),
                    child: ListTile(
                      title: Text(line.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: Text('₹${line.unitPrice.toStringAsFixed(0)} / ${line.unit}'),
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            onPressed: () => shop.setCartQty(line.productId, (line.quantity - 0.5).clamp(0, 100).toDouble()),
                            icon: const Icon(Icons.remove_circle_outline),
                          ),
                          Text('${line.quantity}'),
                          IconButton(
                            onPressed: () => shop.setCartQty(line.productId, (line.quantity + 0.5).clamp(0, 100).toDouble()),
                            icon: const Icon(Icons.add_circle_outline),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _couponCtrl,
                        decoration: const InputDecoration(hintText: 'Coupon code (e.g. FRESH20)', border: OutlineInputBorder(), isDense: true),
                      ),
                    ),
                    const SizedBox(width: 8),
                    FilledButton.tonal(
                      onPressed: () => shop.applyCoupon(_couponCtrl.text),
                      child: const Text('Apply'),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                const Text('Delivery Address', style: TextStyle(fontWeight: FontWeight.bold)),
                ...auth.addresses.map(
                  (a) => RadioListTile<String>(
                    value: a.id,
                    groupValue: _selectedAddressId ?? auth.addresses.first.id,
                    onChanged: (v) => setState(() => _selectedAddressId = v),
                    title: Text('${a.label} — ${a.recipientName}'),
                    subtitle: Text('${a.line1}, ${a.city} ${a.pincode}'),
                  ),
                ),
                const SizedBox(height: 8),
                Text('Delivery Slot ($_deliveryDate)', style: const TextStyle(fontWeight: FontWeight.bold)),
                Wrap(
                  spacing: 8,
                  children: shop.slots.map(
                    (s) => ChoiceChip(
                      label: Text('${s.label} (${s.startTime}-${s.endTime})'),
                      selected: (_selectedSlotId ?? (shop.slots.isNotEmpty ? shop.slots.first.id : null)) == s.id,
                      onSelected: s.isAvailable ? (_) => setState(() => _selectedSlotId = s.id) : null,
                    ),
                  ).toList(),
                ),
                const SizedBox(height: 12),
                const Text('Payment Method', style: TextStyle(fontWeight: FontWeight.bold)),
                Row(
                  children: [
                    Expanded(
                      child: RadioListTile<String>(
                        title: const Text('Cash on Delivery'),
                        value: 'cod',
                        groupValue: _paymentMethod,
                        onChanged: (v) => setState(() => _paymentMethod = v ?? 'cod'),
                      ),
                    ),
                    Expanded(
                      child: RadioListTile<String>(
                        title: const Text('Online (UPI/Card)'),
                        value: 'online',
                        groupValue: _paymentMethod,
                        onChanged: (v) => setState(() => _paymentMethod = v ?? 'online'),
                      ),
                    ),
                  ],
                ),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      children: [
                        _row('Subtotal', '₹${p['subtotal']}'),
                        _row('Discount', '- ₹${p['discount']}'),
                        _row('Delivery Fee', '₹${p['deliveryFee']}'),
                        _row('Tax', '₹${p['taxTotal']}'),
                        const Divider(),
                        _row('Grand Total', '₹${p['grandTotal']}', bold: true),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                FilledButton(
                  onPressed: _placing ? null : _placeOrder,
                  style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
                  child: Text(_placing ? 'Placing order...' : 'Confirm Order (₹${p['grandTotal']})'),
                ),
              ],
            ),
    );
  }

  Widget _row(String label, String value, {bool bold = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(label, style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.normal)),
            Text(value, style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.w500)),
          ],
        ),
      );
}
