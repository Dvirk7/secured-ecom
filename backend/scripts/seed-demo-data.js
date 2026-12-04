/**
 * Populate a dedicated SecureCommerce DEMO database with realistic demo records.
 * SAFETY: refuses to run unless the database name contains "demo", NODE_ENV is
 * not production, and DEMO_SEED_CONFIRM=YES. This resets demo collections.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Seller from '../models/Seller.js';
import Admin from '../models/Admin.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Cart from '../models/Cart.js';
import SecurityEvent from '../models/SecurityEvent.js';
import IpBlock from '../models/IpBlock.js';

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required. Use a dedicated demo database URI.');
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed while NODE_ENV=production.');
if (process.env.DEMO_SEED_CONFIRM !== 'YES') throw new Error('Set DEMO_SEED_CONFIRM=YES only after verifying the dedicated demo database.');

let databaseName = '';
try { databaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\//, '').split('/')[0] || ''); }
catch { throw new Error('Could not safely determine the database name from MONGODB_URI.'); }
if (!databaseName.toLowerCase().includes('demo')) {
  throw new Error(`Refusing to reset database "${databaseName || '(unknown)'}". The database name must contain "demo".`);
}

const demoPassword = process.env.DEMO_ACCOUNT_PASSWORD || 'DemoAccess@2026';
if (demoPassword.length < 12) throw new Error('DEMO_ACCOUNT_PASSWORD must be at least 12 characters.');

const now = Date.now();
const ago = (hours) => new Date(now - hours * 60 * 60 * 1000);
const reservedIps = ['203.0.113.18', '203.0.113.42', '198.51.100.27', '198.51.100.64'];

const productCatalog = [
  { name: 'AeroSound Pro Wireless Headphones', price: 3499, category: 'Electronics', brand: 'AeroSound', stock: 24, description: 'Over-ear wireless headphones with active noise cancellation and a 40-hour battery.', image: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900&q=85' },
  { name: 'PulseFit Smart Watch', price: 4299, category: 'Electronics', brand: 'PulseFit', stock: 18, description: 'Fitness tracking, heart-rate insights and a bright always-on display.', image: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=900&q=85' },
  { name: 'Nova Mechanical Keyboard', price: 2899, category: 'Electronics', brand: 'NovaGear', stock: 31, description: 'Compact mechanical keyboard with tactile switches and adjustable backlighting.', image: 'https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=900&q=85' },
  { name: 'Orbit Portable Bluetooth Speaker', price: 1899, category: 'Electronics', brand: 'Orbit Audio', stock: 27, description: 'Portable water-resistant speaker with balanced stereo sound.', image: 'https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?w=900&q=85' },
  { name: 'Everyday Urban Backpack', price: 1599, category: 'Fashion', brand: 'Northline', stock: 35, description: 'Minimal everyday backpack with a padded laptop compartment.', image: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=900&q=85' },
  { name: 'Classic Minimal Sneakers', price: 2499, category: 'Fashion', brand: 'StreetForm', stock: 22, description: 'Versatile low-top sneakers designed for daily comfort.', image: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=900&q=85' },
  { name: 'Studio Ceramic Coffee Set', price: 1199, category: 'Home', brand: 'Clay & Co', stock: 40, description: 'A two-cup ceramic coffee set with a clean matte finish.', image: 'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?w=900&q=85' },
  { name: 'Luma Desk Lamp', price: 1799, category: 'Home', brand: 'Luma Living', stock: 16, description: 'Adjustable LED desk lamp with warm and cool light modes.', image: 'https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=900&q=85' },
  { name: 'Trail Stainless Steel Bottle', price: 699, category: 'Lifestyle', brand: 'TrailWorks', stock: 55, description: 'Double-wall insulated stainless steel bottle for daily use.', image: 'https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=900&q=85' },
  { name: 'Canvas Everyday Tote', price: 499, category: 'Fashion', brand: 'Northline', stock: 48, description: 'Durable canvas tote with reinforced handles and an inner pocket.', image: 'https://images.unsplash.com/photo-1590874103328-eac38a683ce7?w=900&q=85' },
];

const eventTemplates = [
  ['AUTH_LOGIN_SUCCESS', 'INFO', 'Successful customer sign-in', '/api/auth/login', { detection: 'normal_authentication' }],
  ['AUTH_LOGIN_FAILURE', 'WARN', 'Failed sign-in attempt for a demo account', '/api/auth/login', { detection: 'authentication_failure' }],
  ['BRUTE_FORCE_BLOCKED', 'CRITICAL', 'Repeated failed sign-ins blocked by rate protection', '/api/auth/login', { attempts: 15, windowMinutes: 15, detection: 'brute_force' }],
  ['RATE_LIMIT_HIT', 'WARN', 'API request rate limit exceeded', '/api/products', { requests: 121, windowSeconds: 60, detection: 'api_rate_limit' }],
  ['AUTHZ_ACCESS_DENIED', 'WARN', 'Seller attempted to access a restricted resource', '/api/admin/users', { detection: 'access_control' }],
  ['AUTH_TOKEN_INVALID', 'WARN', 'Invalid or expired bearer token rejected', '/api/orders', { detection: 'invalid_token' }],
  ['SUSPICIOUS_ACTIVITY', 'CRITICAL', 'Correlated authentication failures followed by a successful sign-in', '/api/auth/login', { detection: 'correlated_login_anomaly', confidence: 'medium' }],
  ['ORDER_STATUS_UPDATED', 'INFO', 'Seller updated order fulfilment status', '/api/seller/orders', { detection: 'seller_audit' }],
  ['ADMIN_LOGIN', 'INFO', 'Administrator signed in successfully', '/api/admin/login', { detection: 'admin_audit' }],
  ['AUTH_LOGOUT', 'INFO', 'User session ended and token revoked', '/api/auth/logout', { detection: 'session_management' }],
  ['SESSION_IP_CHANGE', 'WARN', 'Account signed in from a different source IP within a short window', '/api/auth/login', { detectionRule: 'SESSION_SOURCE_CHANGE', confidence: 'low' }],
  ['IP_BLOCKLIST_DENIED', 'WARN', 'Request denied by the internal IP blocklist', '/api/products', { detection: 'internal_ip_blocklist' }],
];

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 12000 });
  console.log(`Connected to dedicated demo database: ${mongoose.connection.name}`);

  // Full reset is confined to the database-name-guarded demo database above.
  await Promise.all([
    User.deleteMany({}), Seller.deleteMany({}), Admin.deleteMany({}),
    Product.deleteMany({}), Order.deleteMany({}), Cart.deleteMany({}), SecurityEvent.deleteMany({}), IpBlock.deleteMany({}),
  ]);

  const sellerA = await Seller.create({ name: 'Aarav Mehta', email: 'aarav.seller@example.com', password: demoPassword, isActive: true });
  const sellerB = await Seller.create({ name: 'Mira Kapoor', email: 'mira.seller@example.com', password: demoPassword, isActive: true });
  const admin = await Admin.create({ name: 'Demo Administrator', email: 'admin.demo@example.com', password: demoPassword, role: 'superadmin', isActive: true });

  const sellers = [sellerA, sellerB];
  const products = [];
  for (let i = 0; i < productCatalog.length; i += 1) {
    const seller = i < 5 ? sellerA : sellerB;
    const product = await Product.create({ ...productCatalog[i], seller: seller._id, isActive: true });
    seller.products.push(product._id);
    products.push(product);
  }
  await Promise.all(sellers.map((seller) => seller.save()));

  const users = await User.create([
    { name: 'Riya Sharma', phone: '9000000001', address: 'Banjara Hills, Hyderabad, Telangana', password: demoPassword },
    { name: 'Kabir Singh', phone: '9000000002', address: 'Madhapur, Hyderabad, Telangana', password: demoPassword },
    { name: 'Ananya Rao', phone: '9000000003', address: 'Kondapur, Hyderabad, Telangana', password: demoPassword },
    { name: 'Dev Malhotra', phone: '9000000004', address: 'Gachibowli, Hyderabad, Telangana', password: demoPassword },
  ]);

  const orderSpecs = [
    { user: users[0], productIndexes: [0, 2], quantities: [1, 1], status: 'delivered', age: 72 },
    { user: users[1], productIndexes: [5], quantities: [1], status: 'shipped', age: 30 },
    { user: users[2], productIndexes: [6, 8], quantities: [2, 1], status: 'confirmed', age: 12 },
    { user: users[3], productIndexes: [1, 3], quantities: [1, 1], status: 'pending', age: 2 },
    { user: users[0], productIndexes: [7], quantities: [1], status: 'cancelled', age: 96 },
    { user: users[2], productIndexes: [9], quantities: [2], status: 'delivered', age: 120 },
  ];
  const orders = [];
  for (const spec of orderSpecs) {
    const items = spec.productIndexes.map((index, position) => ({
      product: products[index]._id,
      quantity: spec.quantities[position],
      price: products[index].price,
    }));
    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const shippingFee = subtotal > 500 ? 0 : 50;
    const order = await Order.create({
      user: spec.user._id, items, subtotal, shippingFee, totalPrice: subtotal + shippingFee,
      paymentMethod: 'Cash on Delivery', status: spec.status,
      shippingAddress: spec.user.address,
      createdAt: ago(spec.age), updatedAt: ago(Math.max(0.5, spec.age - 1)),
      ...(spec.status === 'delivered' ? { deliveredAt: ago(Math.max(1, spec.age - 4)) } : {}),
    });
    orders.push(order);
    if (spec.status !== 'cancelled') {
      for (const item of items) {
        await Product.updateOne({ _id: item.product, stock: { $gte: item.quantity } }, { $inc: { stock: -item.quantity } });
      }
    }
  }

  const events = Array.from({ length: 30 }, (_, index) => {
    const template = eventTemplates[index % eventTemplates.length];
    const ip = reservedIps[index % reservedIps.length];
    const [event, level, message, path, meta] = template;
    const role = ['user', 'seller', 'admin'][index % 3];
    const actorId = role === 'user' ? users[index % users.length]._id.toString()
      : role === 'seller' ? sellers[index % sellers.length]._id.toString()
        : admin._id.toString();
    return {
      timestamp: ago((index * 23 + 4) % 24), level, event,
      requestId: `demo-${String(index + 1).padStart(4, '0')}`,
      ip, method: event.includes('LOGIN') || event.includes('LOGOUT') ? 'POST' : 'GET', path,
      userAgent: 'SecureCommerce-DemoBrowser/1.0',
      userId: actorId,
      role,
      message: `[DEMO DATA] ${message}`,
      meta: { ...meta, demoData: true, sampleRecord: true },
    };
  });
  await SecurityEvent.insertMany(events);
  await IpBlock.create({ ip: '203.0.113.77', reason: 'DEMO DATA — reserved TEST-NET address for blocklist UI preview', source: 'manual', active: true, createdBy: admin._id.toString() });

  console.log('\nDEMO DATA CREATED');
  console.log(`Products: ${products.length}`);
  console.log(`Customers: ${users.length}`);
  console.log(`Sellers: ${sellers.length}`);
  console.log(`Orders: ${orders.length}`);
  console.log(`Security events: ${events.length}`);
  console.log('Active sample IP blocks: 1 (reserved TEST-NET address)');
  console.log(`Admin: ${admin.email}`);
  console.log(`Demo password for all seeded accounts: ${demoPassword}`);
  console.log('Use only in a demo environment. Change demo credentials before any public deployment.');
} catch (error) {
  console.error('Demo seeding failed:', error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
