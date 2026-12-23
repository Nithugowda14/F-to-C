import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import 'forgot_password_screen.dart';
import 'register_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _identifierCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController(text: '+91');
  final _otpCtrl = TextEditingController();
  bool _passwordVisible = false;
  bool _useOtp = false;
  bool _otpSent = false;
  String? _error;

  @override
  void dispose() {
    _identifierCtrl.dispose();
    _passwordCtrl.dispose();
    _phoneCtrl.dispose();
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    setState(() => _error = null);
    final identifier = _identifierCtrl.text.trim();
    final password = _passwordCtrl.text;
    if (identifier.isEmpty || password.isEmpty) {
      setState(() => _error = 'Enter your email/mobile number and password.');
      return;
    }
    try {
      await context.read<AuthProvider>().loginWithPassword(
            identifier: identifier,
            password: password,
          );
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  Future<void> _sendOtp() async {
    setState(() => _error = null);
    try {
      await context.read<AuthProvider>().requestOtp(_phoneCtrl.text.trim());
      setState(() => _otpSent = true);
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  Future<void> _verifyOtp() async {
    setState(() => _error = null);
    try {
      await context.read<AuthProvider>().verifyOtp(
            _phoneCtrl.text.trim(),
            _otpCtrl.text.trim(),
          );
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            colors: [Color(0xFF052E16), Color(0xFF065F46), Color(0xFFECFDF5)],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          ),
        ),
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Container(
                padding: const EdgeInsets.all(24),
                decoration: BoxDecoration(
                  color: const Color(0xE6FFFFFF),
                  borderRadius: BorderRadius.circular(28),
                  border: Border.all(color: const Color(0xCCFFFFFF)),
                  boxShadow: const [
                    BoxShadow(color: Color(0x33064E3B), blurRadius: 32, offset: Offset(0, 18)),
                  ],
                ),
                child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Icon(Icons.eco, size: 64, color: Color(0xFF15803D)),
                const SizedBox(height: 12),
                Text(
                  'FarmFresh Direct',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 4),
                const Text(
                  'Farm Fresh • Direct • Delivered',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.black54),
                ),
                const SizedBox(height: 32),
                if (!_useOtp) ...[
                  TextField(
                    controller: _identifierCtrl,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(
                      labelText: 'Email or Mobile Number',
                      border: OutlineInputBorder(),
                      prefixIcon: Icon(Icons.person_outline),
                    ),
                  ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: _passwordCtrl,
                    obscureText: !_passwordVisible,
                    onSubmitted: (_) => _login(),
                    decoration: InputDecoration(
                      labelText: 'Password',
                      border: OutlineInputBorder(),
                      prefixIcon: const Icon(Icons.lock_outline),
                      suffixIcon: IconButton(
                        tooltip: _passwordVisible ? 'Hide password' : 'Show password',
                        icon: Icon(_passwordVisible ? Icons.visibility_off : Icons.visibility),
                        onPressed: () => setState(() => _passwordVisible = !_passwordVisible),
                      ),
                    ),
                  ),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute(builder: (_) => const ForgotPasswordScreen()),
                      ),
                      child: const Text('Forgot password?'),
                    ),
                  ),
                ] else ...[
                  TextField(
                    controller: _phoneCtrl,
                    keyboardType: TextInputType.phone,
                    enabled: !_otpSent,
                    decoration: const InputDecoration(
                      labelText: 'Mobile Number',
                      hintText: '+919876543210',
                      border: OutlineInputBorder(),
                      prefixIcon: Icon(Icons.phone_android),
                    ),
                  ),
                  if (_otpSent) ...[
                    const SizedBox(height: 14),
                    if (auth.devOtpHint != null)
                      Container(
                        padding: const EdgeInsets.all(10),
                        margin: const EdgeInsets.only(bottom: 10),
                        decoration: BoxDecoration(
                          color: Colors.amber.shade50,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: Colors.amber.shade300),
                        ),
                        child: Text('Dev OTP: ${auth.devOtpHint}', style: const TextStyle(fontWeight: FontWeight.bold)),
                      ),
                    TextField(
                      controller: _otpCtrl,
                      keyboardType: TextInputType.number,
                      maxLength: 6,
                      decoration: const InputDecoration(
                        labelText: '6-digit OTP',
                        border: OutlineInputBorder(),
                        prefixIcon: Icon(Icons.lock_outline),
                      ),
                    ),
                  ],
                ],
                if (_error != null) ...[
                  const SizedBox(height: 12),
                  Text(_error!, style: const TextStyle(color: Colors.red)),
                ],
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: auth.loading
                      ? null
                      : (_useOtp ? (_otpSent ? _verifyOtp : _sendOtp) : _login),
                  style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
                  child: Text(
                    auth.loading
                        ? 'Please wait...'
                        : (_useOtp ? (_otpSent ? 'Verify & Continue' : 'Send OTP') : 'Sign In'),
                  ),
                ),
                if (_useOtp && _otpSent)
                  TextButton(
                    onPressed: () => setState(() => _otpSent = false),
                    child: const Text('Change mobile number'),
                  ),
                TextButton(
                  onPressed: () => setState(() {
                    _useOtp = !_useOtp;
                    _error = null;
                  }),
                  child: Text(_useOtp ? 'Use email or password' : 'Use mobile OTP instead'),
                ),
                const Divider(),
                OutlinedButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const RegisterScreen()),
                  ),
                  child: const Text('Create a customer account'),
                ),
                ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
