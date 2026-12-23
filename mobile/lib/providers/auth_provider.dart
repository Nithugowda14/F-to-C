import 'package:flutter/foundation.dart';
import '../core/api_client.dart';
import '../models/models.dart';

class AuthProvider extends ChangeNotifier {
  final ApiClient api;
  bool loading = false;
  bool authenticated = false;
  String? userId;
  String name = 'Fresh Customer';
  String? phone;
  String? email;
  List<AddressItem> addresses = [];
  String? devOtpHint;

  AuthProvider(this.api);

  Future<void> bootstrap() async {
    final token = await api.getAccessToken();
    if (token == null) return;
    try {
      await loadProfile();
      authenticated = true;
    } catch (_) {
      await api.clearTokens();
      authenticated = false;
    }
    notifyListeners();
  }

  Future<void> requestOtp(String mobileNumber) async {
    loading = true;
    notifyListeners();
    try {
      final data = await api.request('POST', '/auth/otp/request', body: {'phone': mobileNumber}) as Map<String, dynamic>;
      devOtpHint = data['devOtp'] as String?;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> verifyOtp(String mobileNumber, String otp, {String? fullName}) async {
    loading = true;
    notifyListeners();
    try {
      final data = await api.request('POST', '/auth/otp/verify', body: {
        'phone': mobileNumber,
        'otp': otp,
        if (fullName != null && fullName.isNotEmpty) 'name': fullName,
        'privacyAccepted': true,
      }) as Map<String, dynamic>;
      await api.saveTokens(data['accessToken'] as String, data['refreshToken'] as String);
      authenticated = true;
      await loadProfile();
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> registerWithPassword({
    required String name,
    required String email,
    required String phone,
    required String password,
  }) async {
    loading = true;
    notifyListeners();
    try {
      final data = await api.request('POST', '/auth/customer/register', body: {
        'name': name,
        'email': email,
        'phone': phone,
        'password': password,
        'privacyAccepted': true,
      }) as Map<String, dynamic>;
      await api.saveTokens(data['accessToken'] as String, data['refreshToken'] as String);
      authenticated = true;
      await loadProfile();
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> loginWithPassword({
    required String identifier,
    required String password,
  }) async {
    loading = true;
    notifyListeners();
    try {
      final data = await api.request('POST', '/auth/customer/login', body: {
        'identifier': identifier,
        'password': password,
      }) as Map<String, dynamic>;
      await api.saveTokens(data['accessToken'] as String, data['refreshToken'] as String);
      authenticated = true;
      await loadProfile();
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<Map<String, dynamic>> forgotPassword(String identifier) async {
    return await api.request('POST', '/auth/password/forgot', body: {
      'identifier': identifier,
    }) as Map<String, dynamic>;
  }

  Future<void> resetPassword({
    required String identifier,
    required String code,
    required String newPassword,
  }) async {
    await api.request('POST', '/auth/password/reset', body: {
      'identifier': identifier,
      'code': code,
      'newPassword': newPassword,
    });
  }

  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    await api.request('POST', '/auth/change-password', body: {
      'currentPassword': currentPassword,
      'newPassword': newPassword,
    });
  }

  Future<void> loadProfile() async {
    final data = await api.request('GET', '/auth/me') as Map<String, dynamic>;
    userId = data['id'] as String?;
    name = (data['name'] as String?) ?? 'Fresh Customer';
    phone = data['phone'] as String?;
    email = data['email'] as String?;
    final rawAddrs = (data['addresses'] as List<dynamic>?) ?? [];
    addresses = rawAddrs.map((e) => AddressItem.fromJson(e as Map<String, dynamic>)).toList();
    notifyListeners();
  }

  Future<void> updateProfile({String? newName, String? newEmail}) async {
    await api.request('PATCH', '/auth/me', body: {
      if (newName != null && newName.isNotEmpty) 'name': newName,
      if (newEmail != null && newEmail.isNotEmpty) 'email': newEmail,
    });
    await loadProfile();
  }

  Future<void> addAddress(Map<String, dynamic> payload) async {
    await api.request('POST', '/auth/me/addresses', body: payload);
    await loadProfile();
  }

  Future<void> deleteAddress(String id) async {
    await api.request('DELETE', '/auth/me/addresses/$id');
    await loadProfile();
  }

  Future<void> logout() async {
    try {
      await api.request('POST', '/auth/logout');
    } catch (_) {}
    await api.clearTokens();
    authenticated = false;
    addresses = [];
    notifyListeners();
  }
}
