import 'package:flutter/foundation.dart';
import '../core/api_client.dart';
import '../models/models.dart';

class ShopProvider extends ChangeNotifier {
  final ApiClient api;
  List<CategoryItem> categories = [];
  List<BannerItem> banners = [];
  List<ProductItem> products = [];
  List<CartLine> cartItems = [];
  List<DeliverySlotItem> slots = [];
  List<OrderSummary> orders = [];
  List<Map<String, dynamic>> notifications = [];
  List<Map<String, dynamic>> tickets = [];
  Map<String, dynamic> pricing = {
    'subtotal': 0.0,
    'discount': 0.0,
    'deliveryFee': 0.0,
    'taxTotal': 0.0,
    'grandTotal': 0.0,
    'freeDeliveryRemaining': 299.0,
  };
  List<String> cartWarnings = [];
  bool loading = false;

  ShopProvider(this.api);

  Future<void> loadHome({String query = '', String? categoryId, bool organic = false}) async {
    loading = true;
    notifyListeners();
    try {
      final params = <String, String>{};
      if (query.trim().isNotEmpty) params['q'] = query.trim();
      if (categoryId != null && categoryId.isNotEmpty) params['categoryId'] = categoryId;
      if (organic) params['organic'] = 'true';
      final qs = Uri(queryParameters: params).query;

      final results = await Future.wait([
        api.request('GET', '/catalog/categories'),
        api.request('GET', '/catalog/banners'),
        api.request('GET', '/catalog/products${qs.isNotEmpty ? '?$qs' : ''}'),
      ]);

      categories = ((results[0] as List<dynamic>?) ?? [])
          .map((e) => CategoryItem.fromJson(e as Map<String, dynamic>))
          .toList();
      banners = ((results[1] as List<dynamic>?) ?? [])
          .map((e) => BannerItem.fromJson(e as Map<String, dynamic>))
          .toList();
      products = ((results[2] as List<dynamic>?) ?? [])
          .map((e) => ProductItem.fromJson(e as Map<String, dynamic>))
          .toList();
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> loadCart() async {
    final data = await api.request('GET', '/cart') as Map<String, dynamic>;
    final rawItems = (data['items'] as List<dynamic>?) ?? [];
    cartItems = rawItems.map((e) => CartLine.fromJson(e as Map<String, dynamic>)).toList();
    pricing = (data['pricing'] as Map<String, dynamic>?) ?? pricing;
    cartWarnings = ((data['warnings'] as List<dynamic>?) ?? []).map((e) => e.toString()).toList();
    notifyListeners();
  }

  Future<void> setCartQty(String productId, double qty) async {
    await api.request('PUT', '/cart/items', body: {'productId': productId, 'quantity': qty});
    await loadCart();
  }

  Future<void> applyCoupon(String code) async {
    await api.request('POST', '/cart/coupon', body: {'code': code.trim()});
    await loadCart();
  }

  Future<void> loadSlots(String date) async {
    final raw = (await api.request('GET', '/catalog/delivery-slots?date=$date') as List<dynamic>?) ?? [];
    slots = raw.map((e) => DeliverySlotItem.fromJson(e as Map<String, dynamic>)).toList();
    notifyListeners();
  }

  Future<Map<String, dynamic>> checkout({
    required String addressId,
    required String slotId,
    required String deliveryDate,
    required String paymentMethod,
    required String idempotencyKey,
  }) async {
    final res = await api.request('POST', '/orders/checkout', body: {
      'addressId': addressId,
      'slotId': slotId,
      'deliveryDate': deliveryDate,
      'paymentMethod': paymentMethod,
      'idempotencyKey': idempotencyKey,
    }) as Map<String, dynamic>;
    await loadCart();
    await loadOrders();
    return res;
  }

  Future<void> loadOrders() async {
    final raw = (await api.request('GET', '/orders') as List<dynamic>?) ?? [];
    orders = raw.map((e) => OrderSummary.fromJson(e as Map<String, dynamic>)).toList();
    notifyListeners();
  }

  Future<void> reorder(String orderId) async {
    await api.request('POST', '/orders/$orderId/reorder');
    await loadCart();
  }

  Future<void> cancelOrder(String orderId, String reason) async {
    await api.request('POST', '/orders/$orderId/cancel', body: {'reason': reason});
    await loadOrders();
  }

  Future<void> loadNotifications() async {
    final raw = (await api.request('GET', '/orders/notifications/me') as List<dynamic>?) ?? [];
    notifications = raw.cast<Map<String, dynamic>>();
    notifyListeners();
  }

  Future<void> loadTickets() async {
    final raw = (await api.request('GET', '/orders/support/tickets') as List<dynamic>?) ?? [];
    tickets = raw.cast<Map<String, dynamic>>();
    notifyListeners();
  }

  Future<void> createTicket({required String category, required String subject, required String message, String? orderId}) async {
    await api.request('POST', '/orders/support/tickets', body: {
      'category': category,
      'subject': subject,
      'message': message,
      if (orderId != null) 'orderId': orderId,
    });
    await loadTickets();
  }
}
