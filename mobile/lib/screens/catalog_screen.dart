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
      builder: (_) => Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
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
      appBar: AppBar(title: const Text('FarmFresh Direct')),
      body: RefreshIndicator(
        onRefresh: () async => _refresh(),
        child: ListView(
          padding: const EdgeInsets.all(14),
          children: [
            TextField(
              controller: _searchCtrl,
              onSubmitted: (_) => _refresh(),
              decoration: InputDecoration(
                hintText: 'Search fresh tomatoes, spinach, onions...',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: IconButton(icon: const Icon(Icons.tune), onPressed: () {
                  setState(() => _organicOnly = !_organicOnly);
                  _refresh();
                }),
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
            const SizedBox(height: 14),
            SizedBox(
              height: 40,
              child: ListView(
                scrollDirection: Axis.horizontal,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: const Text('All'),
                      selected: _selectedCategory == null,
                      onSelected: (_) {
                        setState(() => _selectedCategory = null);
                        _refresh();
                      },
                    ),
                  ),
                  ...shop.categories.map(
                    (c) => Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: Text(c.name),
                        selected: _selectedCategory == c.id,
                        onSelected: (_) {
                          setState(() => _selectedCategory = c.id);
                          _refresh();
                        },
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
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
                    color: Colors.white,
                    elevation: 0.5,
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
                                child: const Icon(Icons.spa, size: 42, color: Color(0xFF15803D)),
                              ),
                            ),
                            const SizedBox(height: 8),
                            Text(p.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600)),
                            Text('${p.unitStep} ${p.unit} step', style: const TextStyle(fontSize: 11, color: Colors.black54)),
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
