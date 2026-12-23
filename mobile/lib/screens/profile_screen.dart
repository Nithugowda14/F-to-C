import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../providers/shop_provider.dart';

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key});

  void _showAddAddress(BuildContext context) {
    final labelCtrl = TextEditingController(text: 'Home');
    final line1Ctrl = TextEditingController();
    final cityCtrl = TextEditingController(text: 'Jodhpur');
    final stateCtrl = TextEditingController(text: 'Rajasthan');
    final pinCtrl = TextEditingController();
    final auth = context.read<AuthProvider>();

    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Add Delivery Address'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: labelCtrl, decoration: const InputDecoration(labelText: 'Label (Home/Work)')),
              TextField(controller: line1Ctrl, decoration: const InputDecoration(labelText: 'Street / Flat')),
              TextField(controller: cityCtrl, decoration: const InputDecoration(labelText: 'City')),
              TextField(controller: stateCtrl, decoration: const InputDecoration(labelText: 'State')),
              TextField(controller: pinCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: '6-digit Pincode')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              await auth.addAddress({
                'label': labelCtrl.text.trim(),
                'recipientName': auth.name,
                'phone': auth.phone ?? '+919876543210',
                'line1': line1Ctrl.text.trim(),
                'city': cityCtrl.text.trim(),
                'state': stateCtrl.text.trim(),
                'pincode': pinCtrl.text.trim(),
                'isDefault': true,
              });
              if (context.mounted) Navigator.pop(context);
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
  }

  void _showChangePassword(BuildContext context) {
    final currentCtrl = TextEditingController();
    final newCtrl = TextEditingController();
    final confirmCtrl = TextEditingController();
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Change Password'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: currentCtrl,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Current Password'),
            ),
            TextField(
              controller: newCtrl,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'New Password'),
            ),
            TextField(
              controller: confirmCtrl,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Confirm New Password'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              if (newCtrl.text.length < 8 || newCtrl.text != confirmCtrl.text) {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Use at least 8 characters and confirm the new password.')),
                );
                return;
              }
              try {
                await context.read<AuthProvider>().changePassword(
                      currentPassword: currentCtrl.text,
                      newPassword: newCtrl.text,
                    );
                if (context.mounted) {
                  Navigator.pop(context);
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Password changed.')),
                  );
                }
              } catch (e) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
                }
              }
            },
            child: const Text('Update'),
          ),
        ],
      ),
    );
  }

  void _showSupportDialog(BuildContext context) {
    final subjectCtrl = TextEditingController();
    final msgCtrl = TextEditingController();
    showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Report an Issue'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: subjectCtrl, decoration: const InputDecoration(labelText: 'Subject')),
            TextField(controller: msgCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Describe issue')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              await context.read<ShopProvider>().createTicket(
                    category: 'delivery',
                    subject: subjectCtrl.text.trim(),
                    message: msgCtrl.text.trim(),
                  );
              if (context.mounted) {
                Navigator.pop(context);
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Support ticket submitted!')));
              }
            },
            child: const Text('Submit'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    return Scaffold(
      appBar: AppBar(title: const Text('Account & Support')),
      body: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          Card(
            color: Colors.white,
            child: ListTile(
              leading: const CircleAvatar(child: Icon(Icons.person)),
              title: Text(auth.name, style: const TextStyle(fontWeight: FontWeight.bold)),
              subtitle: Text(auth.phone ?? auth.email ?? ''),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text('Saved Addresses', style: TextStyle(fontWeight: FontWeight.bold)),
              TextButton.icon(onPressed: () => _showAddAddress(context), icon: const Icon(Icons.add), label: const Text('Add')),
            ],
          ),
          ...auth.addresses.map(
            (a) => Card(
              color: Colors.white,
              child: ListTile(
                title: Text('${a.label} ${a.isDefault ? "(Default)" : ""}'),
                subtitle: Text('${a.line1}, ${a.city}, ${a.state} ${a.pincode}'),
                trailing: IconButton(icon: const Icon(Icons.delete_outline), onPressed: () => auth.deleteAddress(a.id)),
              ),
            ),
          ),
          const SizedBox(height: 12),
          ListTile(
            tileColor: Colors.white,
            leading: const Icon(Icons.lock_reset),
            title: const Text('Change Password'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _showChangePassword(context),
          ),
          const SizedBox(height: 6),
          ListTile(
            tileColor: Colors.white,
            leading: const Icon(Icons.support_agent),
            title: const Text('Support & Issue Reporting'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _showSupportDialog(context),
          ),
          const SizedBox(height: 6),
          ListTile(
            tileColor: Colors.white,
            leading: const Icon(Icons.notifications_outlined),
            title: const Text('Order Notifications'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.read<ShopProvider>().loadNotifications(),
          ),
          const SizedBox(height: 20),
          OutlinedButton.icon(
            onPressed: () => auth.logout(),
            icon: const Icon(Icons.logout, color: Colors.red),
            label: const Text('Sign Out', style: TextStyle(color: Colors.red)),
          ),
        ],
      ),
    );
  }
}
