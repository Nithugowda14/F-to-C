class CategoryItem {
  final String id;
  final String name;
  final String slug;
  final String? description;
  final String? imageUrl;

  CategoryItem({required this.id, required this.name, required this.slug, this.description, this.imageUrl});

  factory CategoryItem.fromJson(Map<String, dynamic> j) => CategoryItem(
        id: j['_id'] as String,
        name: j['name'] as String,
        slug: j['slug'] as String,
        description: j['description'] as String?,
        imageUrl: j['imageUrl'] as String?,
      );
}

class BannerItem {
  final String id;
  final String title;
  final String? subtitle;
  final String imageUrl;
  final String? ctaText;

  BannerItem({required this.id, required this.title, this.subtitle, required this.imageUrl, this.ctaText});

  factory BannerItem.fromJson(Map<String, dynamic> j) => BannerItem(
        id: j['_id'] as String,
        title: j['title'] as String,
        subtitle: j['subtitle'] as String?,
        imageUrl: j['imageUrl'] as String,
        ctaText: j['ctaText'] as String?,
      );
}

class ProductItem {
  final String id;
  final String sku;
  final String name;
  final String? kannadaName;
  final String unit;
  final double unitStep;
  final double sellingPrice;
  final double mrp;
  final double availableStock;
  final String stockStatus;
  final String? description;
  final String? originFarm;
  final bool isOrganic;
  final bool isSeasonal;
  final bool isBestSeller;
  final bool isFeatured;
  final List<String> images;
  final String imageStatus;

  ProductItem({
    required this.id,
    required this.sku,
    required this.name,
    this.kannadaName,
    required this.unit,
    required this.unitStep,
    required this.sellingPrice,
    required this.mrp,
    required this.availableStock,
    required this.stockStatus,
    this.description,
    this.originFarm,
    required this.isOrganic,
    this.isSeasonal = false,
    this.isBestSeller = false,
    required this.isFeatured,
    required this.images,
    this.imageStatus = 'needs_review',
  });

  factory ProductItem.fromJson(Map<String, dynamic> j) => ProductItem(
        id: j['_id'] as String,
        sku: (j['sku'] as String?) ?? '',
        name: j['name'] as String,
        kannadaName: j['kannadaName'] as String?,
        unit: (j['unit'] as String?) ?? 'kg',
        unitStep: ((j['unitStep'] as num?) ?? 0.5).toDouble(),
        sellingPrice: ((j['sellingPrice'] as num?) ?? 0).toDouble(),
        mrp: ((j['mrp'] as num?) ?? 0).toDouble(),
        availableStock: ((j['availableStock'] as num?) ?? 0).toDouble(),
        stockStatus: (j['stockStatus'] as String?) ?? 'in_stock',
        description: j['description'] as String?,
        originFarm: j['originFarm'] as String?,
        isOrganic: (j['isOrganic'] as bool?) ?? false,
        isSeasonal: (j['isSeasonal'] as bool?) ?? false,
        isBestSeller: (j['isBestSeller'] as bool?) ?? false,
        isFeatured: (j['isFeatured'] as bool?) ?? false,
        images: ((j['images'] as List<dynamic>?) ?? []).map((e) => e.toString()).toList(),
        imageStatus: (j['imageStatus'] as String?) ?? 'needs_review',
      );
}

class AddressItem {
  final String id;
  final String label;
  final String recipientName;
  final String phone;
  final String line1;
  final String? line2;
  final String city;
  final String state;
  final String pincode;
  final bool isDefault;

  AddressItem({
    required this.id,
    required this.label,
    required this.recipientName,
    required this.phone,
    required this.line1,
    this.line2,
    required this.city,
    required this.state,
    required this.pincode,
    required this.isDefault,
  });

  factory AddressItem.fromJson(Map<String, dynamic> j) => AddressItem(
        id: (j['_id'] as String?) ?? '',
        label: (j['label'] as String?) ?? 'Home',
        recipientName: (j['recipientName'] as String?) ?? '',
        phone: (j['phone'] as String?) ?? '',
        line1: (j['line1'] as String?) ?? '',
        line2: j['line2'] as String?,
        city: (j['city'] as String?) ?? '',
        state: (j['state'] as String?) ?? '',
        pincode: (j['pincode'] as String?) ?? '',
        isDefault: (j['isDefault'] as bool?) ?? false,
      );
}

class DeliverySlotItem {
  final String id;
  final String label;
  final String startTime;
  final String endTime;
  final int remainingCapacity;
  final bool isAvailable;

  DeliverySlotItem({
    required this.id,
    required this.label,
    required this.startTime,
    required this.endTime,
    required this.remainingCapacity,
    required this.isAvailable,
  });

  factory DeliverySlotItem.fromJson(Map<String, dynamic> j) => DeliverySlotItem(
        id: j['_id'] as String,
        label: j['label'] as String,
        startTime: j['startTime'] as String,
        endTime: j['endTime'] as String,
        remainingCapacity: ((j['remainingCapacity'] as num?) ?? 0).toInt(),
        isAvailable: (j['isAvailable'] as bool?) ?? true,
      );
}

class CartLine {
  final String productId;
  final String name;
  final String unit;
  final double quantity;
  final double unitPrice;
  final double lineSubtotal;
  final bool inStock;

  CartLine({
    required this.productId,
    required this.name,
    required this.unit,
    required this.quantity,
    required this.unitPrice,
    required this.lineSubtotal,
    required this.inStock,
  });

  factory CartLine.fromJson(Map<String, dynamic> j) => CartLine(
        productId: j['productId'] as String,
        name: j['name'] as String,
        unit: j['unit'] as String,
        quantity: ((j['quantity'] as num?) ?? 1).toDouble(),
        unitPrice: ((j['unitPrice'] as num?) ?? 0).toDouble(),
        lineSubtotal: ((j['lineSubtotal'] as num?) ?? 0).toDouble(),
        inStock: (j['inStock'] as bool?) ?? true,
      );
}

class OrderSummary {
  final String id;
  final String orderNumber;
  final String invoiceNumber;
  final String status;
  final double grandTotal;
  final String paymentMethod;
  final String paymentStatus;
  final String slotLabel;
  final String slotDate;
  final String createdAt;
  final List<dynamic> items;
  final List<OrderStatusHistoryItem> statusHistory;

  OrderSummary({
    required this.id,
    required this.orderNumber,
    required this.invoiceNumber,
    required this.status,
    required this.grandTotal,
    required this.paymentMethod,
    required this.paymentStatus,
    required this.slotLabel,
    required this.slotDate,
    required this.createdAt,
    required this.items,
    required this.statusHistory,
  });

  factory OrderSummary.fromJson(Map<String, dynamic> j) {
    final pricing = (j['pricing'] as Map<String, dynamic>?) ?? {};
    final payment = (j['payment'] as Map<String, dynamic>?) ?? {};
    final slot = (j['deliverySlot'] as Map<String, dynamic>?) ?? {};
    return OrderSummary(
      id: j['_id'] as String,
      orderNumber: (j['orderNumber'] as String?) ?? '',
      invoiceNumber: (j['invoiceNumber'] as String?) ?? '',
      status: (j['status'] as String?) ?? 'confirmed',
      grandTotal: ((pricing['grandTotal'] as num?) ?? 0).toDouble(),
      paymentMethod: (payment['method'] as String?) ?? 'cod',
      paymentStatus: (payment['status'] as String?) ?? 'pending',
      slotLabel: (slot['label'] as String?) ?? '',
      slotDate: (slot['date'] as String?) ?? '',
      createdAt: (j['createdAt'] as String?) ?? '',
      items: (j['items'] as List<dynamic>?) ?? [],
      statusHistory: ((j['statusHistory'] as List<dynamic>?) ?? [])
          .map((e) => OrderStatusHistoryItem.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }
}

class OrderStatusHistoryItem {
  final String status;
  final String? note;
  final String at;

  OrderStatusHistoryItem({required this.status, this.note, required this.at});

  factory OrderStatusHistoryItem.fromJson(Map<String, dynamic> j) => OrderStatusHistoryItem(
        status: (j['status'] as String?) ?? '',
        note: j['note'] as String?,
        at: (j['at'] as String?) ?? '',
      );
}
