import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../models/models.dart';
import '../providers/shop_provider.dart';

class CatalogScreen extends StatefulWidget {
  const CatalogScreen({super.key});

  @override
  State<CatalogScreen> createState() => _CatalogScreenState();
}

class _CatalogScreenState extends State<CatalogScreen> {
  final _searchCtrl = TextEditingController();
  String? _selectedCategory;
  bool _organicOnly = false;

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  void _refresh() {
    context.read<ShopProvider>().loadHome(
          query: _searchCtrl.text,
          categoryId: _selectedCategory,
          organic: _organicOnly,
        );
  }

  void _showProductDetail(ProductItem p) {
    showModalBottomSheet(
      context: context,
      showDragHandle: true,
      backgroundColor: const Color(0xF2FFFFFF),
      builder: (_) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (p.images.isNotEmpty)
              ClipRRect(
                borderRadius: BorderRadius.circular(18),
                child: AspectRatio(
                  aspectRatio: 16 / 9,
                  child: Image.network(
                    p.images.first,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => const ColoredBox(
                      color: Color(0xFFE8F5EE),
                      child: Icon(Icons.eco, size: 54, color: Color(0xFF059669)),
                    ),
                  ),
                ),
              ),
            const SizedBox(height: 14),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(child: Text(p.name, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold))),
                if (p.isOrganic)
                  const Chip(label: Text('Organic'), visualDensity: VisualDensity.compact),
              ],
            ),
            if (p.originFarm != null) Text('Direct from ${p.originFarm}', style: const TextStyle(color: Colors.green)),
            const SizedBox(height: 8),
            Text(p.description ?? 'Freshly harvested direct from partner farms.'),
            const SizedBox(height: 12),
            Text('₹${p.sellingPrice.toStringAsFixed(0)} / ${p.unit}  (MRP ₹${p.mrp.toStringAsFixed(0)})',
                style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(
              p.availableStock > 0 ? 'In stock (${p.availableStock} ${p.unit} left)' : 'Out of stock',
              style: TextStyle(color: p.availableStock > 0 ? Colors.green.shade700 : Colors.red),
            ),
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: p.availableStock <= 0
                    ? null
                    : () async {
                        await context.read<ShopProvider>().setCartQty(p.id, p.unitStep);
                        if (mounted) Navigator.pop(context);
                      },
                icon: const Icon(Icons.add_shopping_cart),
                label: Text('Add ${p.unitStep} ${p.unit} to Cart'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final shop = context.watch<ShopProvider>();
    return Scaffold(
      appBar: AppBar(
        title: const Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.eco, color: Color(0xFF059669)),
            SizedBox(width: 8),
            Text('FarmFresh Direct', style: TextStyle(fontWeight: FontWeight.w800)),
          ],
        ),
      ),
      body: RefreshIndicator(
        onRefresh: () async => _refresh(),
        child: ListView(
          padding: const EdgeInsets.all(14),
          children: [
            Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(26),
                gradient: const LinearGradient(
                  colors: [Color(0xFF064E3B), Color(0xFF059669)],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                boxShadow: const [
                  BoxShadow(color: Color(0x33064E3B), blurRadius: 24, offset: Offset(0, 12)),
                ],
              ),
              child: const Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Fresh From Farm to Your Home',
                    style: TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w800, height: 1.12),
                  ),
                  SizedBox(height: 8),
                  Text(
                    'Handpicked produce, clear pricing, and dependable doorstep delivery.',
                    style: TextStyle(color: Color(0xD9FFFFFF), fontSize: 13),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _searchCtrl,
              onSubmitted: (_) => _refresh(),
              decoration: InputDecoration(
                hintText: 'Search fresh tomatoes, spinach, onions...',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: PopupMenuButton<String>(
                  tooltip: 'Filters',
                  icon: const Icon(Icons.tune),
                  onSelected: (value) {
                    if (value == 'organic') {
                      setState(() => _organicOnly = !_organicOnly);
                    } else {
                      setState(() => _selectedCategory = value == 'all' ? null : value);
                    }
                    _refresh();
                  },
                  itemBuilder: (_) => [
                    const PopupMenuItem(value: 'organic', child: Text('Organic only')),
                    const PopupMenuDivider(),
                    const PopupMenuItem(value: 'all', child: Text('All categories')),
                    ...shop.categories.map((c) => PopupMenuItem(value: c.id, child: Text(c.name))),
                  ],
                ),
                filled: true,
                fillColor: Colors.white,
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
              ),
            ),
            const SizedBox(height: 12),
            if (shop.banners.isNotEmpty)
              SizedBox(
                height: 120,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: shop.banners.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 10),
                  itemBuilder: (_, i) {
                    final b = shop.banners[i];
                    return Container(
                      width: 300,
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(14),
                        gradient: const LinearGradient(colors: [Color(0xFF15803D), Color(0xFF16A34A)]),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Text(b.title, style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                          if (b.subtitle != null)
                            Text(b.subtitle!, maxLines: 2, style: const TextStyle(color: Colors.white70, fontSize: 12)),
                        ],
                      ),
                    );
                  },
                ),
              ),
            const SizedBox(height: 16),
            Row(
              children: [
                const Expanded(
                  child: Text(
                    'Fresh today',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: Color(0xFF064E3B)),
                  ),
                ),
                if (_organicOnly)
                  const Chip(
                    label: Text('Organic'),
                    visualDensity: VisualDensity.compact,
                    backgroundColor: Color(0xFFD1FAE5),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            if (shop.loading)
              const Center(child: Padding(padding: EdgeInsets.all(32), child: CircularProgressIndicator()))
            else if (shop.products.isEmpty)
              const Center(child: Padding(padding: EdgeInsets.all(32), child: Text('No fresh produce matched your filter.')))
            else
              GridView.builder(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                itemCount: shop.products.length,
                gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: 2,
                  childAspectRatio: 0.78,
                  crossAxisSpacing: 10,
                  mainAxisSpacing: 10,
                ),
                itemBuilder: (_, i) {
                  final p = shop.products[i];
                  return Card(
                    clipBehavior: Clip.antiAlias,
                    child: InkWell(
                      onTap: () => _showProductDetail(p),
                      child: Padding(
                        padding: const EdgeInsets.all(10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Container(
                                width: double.infinity,
                                decoration: BoxDecoration(
                                  color: Colors.green.shade50,
                                  borderRadius: BorderRadius.circular(10),
                                ),
                                child: p.images.isEmpty
                                    ? const Icon(Icons.eco, size: 44, color: Color(0xFF059669))
                                    : Image.network(
                                        p.images.first,
                                        fit: BoxFit.cover,
                                        errorBuilder: (_, __, ___) =>
                                            const Icon(Icons.eco, size: 44, color: Color(0xFF059669)),
                                      ),
                              ),
                            ),
                            const SizedBox(height: 8),
                            Text(p.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600)),
                            Text(
                              p.availableStock > 0 ? 'In stock · ${p.availableStock} ${p.unit}' : 'Out of stock',
                              style: TextStyle(
                                fontSize: 11,
                                color: p.availableStock > 0 ? const Color(0xFF047857) : Colors.red,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text('₹${p.sellingPrice.toStringAsFixed(0)}/${p.unit}', style: const TextStyle(fontWeight: FontWeight.bold)),
                                IconButton.filledTonal(
                                  iconSize: 18,
                                  onPressed: p.availableStock <= 0
                                      ? null
                                      : () => context.read<ShopProvider>().setCartQty(p.id, p.unitStep),
                                  icon: const Icon(Icons.add),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
          ],
        ),
      ),
    );
  }
}
