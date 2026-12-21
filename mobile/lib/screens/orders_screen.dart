import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/shop_provider.dart';
import '../models/models.dart';

class OrdersScreen extends StatelessWidget {
  const OrdersScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final shop = context.watch<ShopProvider>();
    return Scaffold(
      appBar: AppBar(title: const Text('My Orders')),
      body: RefreshIndicator(
        onRefresh: () => shop.loadOrders(),
        child: shop.orders.isEmpty
            ? const Center(child: Text('No orders yet.'))
            : ListView.builder(
                padding: const EdgeInsets.all(12),
                itemCount: shop.orders.length,
                itemBuilder: (_, i) {
                  final o = shop.orders[i];
                  return Card(
                    color: Colors.white,
                    margin: const EdgeInsets.only(bottom: 10),
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(o.orderNumber, style: const TextStyle(fontWeight: FontWeight.bold)),
                              Chip(
                                label: Text(o.status.replaceAll('_', ' ')),
                                visualDensity: VisualDensity.compact,
                              ),
                            ],
                          ),
                          Text('Slot: ${o.slotDate} (${o.slotLabel})', style: const TextStyle(fontSize: 12, color: Colors.black54)),
                          Text('Total: ₹${o.grandTotal.toStringAsFixed(0)} · ${o.paymentMethod.toUpperCase()} (${o.paymentStatus})',
                              style: const TextStyle(fontWeight: FontWeight.w600)),
                          Text('Invoice: ${o.invoiceNumber}', style: const TextStyle(fontSize: 11, color: Colors.black45)),
                          const SizedBox(height: 8),
                          _OrderTracking(order: o),
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              OutlinedButton.icon(
                                onPressed: () async {
                                  await shop.reorder(o.id);
                                  if (context.mounted) {
                                    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Items added to cart!')));
                                  }
                                },
                                icon: const Icon(Icons.replay, size: 16),
                                label: const Text('Reorder'),
                              ),
                              const SizedBox(width: 8),
                              if (o.status == 'confirmed' || o.status == 'pending_payment')
                                TextButton(
                                  onPressed: () => shop.cancelOrder(o.id, 'Changed my mind'),
                                  child: const Text('Cancel', style: TextStyle(color: Colors.red)),
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }
}

class _OrderTracking extends StatelessWidget {
  final OrderSummary order;

  const _OrderTracking({required this.order});

  static const _steps = [
    ('pending_payment', 'Payment'),
    ('confirmed', 'Confirmed'),
    ('picking', 'Picking'),
    ('packed', 'Packed'),
    ('ready_for_delivery', 'Ready'),
    ('assigned', 'Rider assigned'),
    ('out_for_delivery', 'On the way'),
    ('delivered', 'Delivered'),
  ];

  @override
  Widget build(BuildContext context) {
    final currentIndex = _steps.indexWhere((step) => step.$1 == order.status);
    final exceptionStatus = {'cancelled', 'refunded', 'failed_delivery'}.contains(order.status);
    if (exceptionStatus) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: Colors.red.withOpacity(0.08),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Text(
          'Order status: ${order.status.replaceAll('_', ' ')}',
          style: const TextStyle(color: Colors.redAccent, fontWeight: FontWeight.w600),
        ),
      );
    }

    final activeIndex = currentIndex < 0 ? 0 : currentIndex;
    final latest = order.statusHistory.isNotEmpty ? order.statusHistory.last : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text('Live order tracking', style: TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        ..._steps.asMap().entries.map((entry) {
          final index = entry.key;
          final step = entry.value;
          final complete = index <= activeIndex;
          final current = index == activeIndex;
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Column(
                children: [
                  Container(
                    width: 20,
                    height: 20,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: complete ? Theme.of(context).colorScheme.primary : Colors.grey.shade300,
                    ),
                    child: Icon(
                      current ? Icons.radio_button_checked : (complete ? Icons.check : Icons.circle_outlined),
                      size: 14,
                      color: complete ? Colors.white : Colors.grey,
                    ),
                  ),
                  if (index < _steps.length - 1)
                    Container(width: 2, height: 20, color: complete ? Theme.of(context).colorScheme.primary : Colors.grey.shade300),
                ],
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 1),
                  child: Text(
                    step.$2,
                    style: TextStyle(
                      fontWeight: current ? FontWeight.w700 : FontWeight.w500,
                      color: complete ? Colors.black87 : Colors.black45,
                    ),
                  ),
                ),
              ),
            ],
          );
        }),
        if (latest?.note?.isNotEmpty == true)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(latest!.note!, style: const TextStyle(fontSize: 11, color: Colors.black54)),
          ),
      ],
    );
  }
}
