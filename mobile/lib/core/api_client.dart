import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'config.dart';

class ApiException implements Exception {
  final int statusCode;
  final String code;
  final String message;

  ApiException(this.statusCode, this.code, this.message);

  @override
  String toString() => message;
}

class ApiClient {
  static const _accessKey = 'ff_access_token';
  static const _refreshKey = 'ff_refresh_token';
  final FlutterSecureStorage _storage = const FlutterSecureStorage();
  final http.Client _http = http.Client();

  Future<String?> getAccessToken() => _storage.read(key: _accessKey);

  Future<void> saveTokens(String accessToken, String refreshToken) async {
    await _storage.write(key: _accessKey, value: accessToken);
    await _storage.write(key: _refreshKey, value: refreshToken);
  }

  Future<void> clearTokens() async {
    await _storage.delete(key: _accessKey);
    await _storage.delete(key: _refreshKey);
  }

  Future<bool> _refresh() async {
    final rt = await _storage.read(key: _refreshKey);
    if (rt == null || rt.isEmpty) return false;
    final res = await _http.post(
      Uri.parse('${AppConfig.apiBaseUrl}/auth/refresh'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'refreshToken': rt}),
    );
    if (res.statusCode != 200) return false;
    final body = jsonDecode(res.body) as Map<String, dynamic>;
    final data = body['data'] as Map<String, dynamic>?;
    if (data == null || data['accessToken'] == null) return false;
    await saveTokens(data['accessToken'] as String, data['refreshToken'] as String);
    return true;
  }

  Future<dynamic> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool retry = true,
  }) async {
    final token = await getAccessToken();
    final uri = Uri.parse('${AppConfig.apiBaseUrl}$path');
    final headers = <String, String>{
      'Content-Type': 'application/json',
      if (token != null) 'Authorization': 'Bearer $token',
    };

    late http.Response res;
    switch (method.toUpperCase()) {
      case 'GET':
        res = await _http.get(uri, headers: headers);
        break;
      case 'POST':
        res = await _http.post(uri, headers: headers, body: body != null ? jsonEncode(body) : null);
        break;
      case 'PUT':
        res = await _http.put(uri, headers: headers, body: body != null ? jsonEncode(body) : null);
        break;
      case 'PATCH':
        res = await _http.patch(uri, headers: headers, body: body != null ? jsonEncode(body) : null);
        break;
      case 'DELETE':
        res = await _http.delete(uri, headers: headers);
        break;
      default:
        throw ApiException(500, 'BAD_METHOD', 'Unsupported HTTP method');
    }

    if (res.statusCode == 401 && retry && await _refresh()) {
      return request(method, path, body: body, retry: false);
    }

    final decoded = res.body.isNotEmpty ? jsonDecode(res.body) as Map<String, dynamic> : <String, dynamic>{};
    if (res.statusCode >= 400) {
      final err = decoded['error'] as Map<String, dynamic>?;
      throw ApiException(
        res.statusCode,
        (err?['code'] as String?) ?? 'API_ERROR',
        (err?['message'] as String?) ?? 'Request failed (${res.statusCode})',
      );
    }
    return decoded['data'];
  }
}
