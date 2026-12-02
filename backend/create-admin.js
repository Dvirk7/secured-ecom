import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Admin from './models/Admin.js';

dotenv.config();

const createDefaultAdmin = async () => {
  try {
    if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) {
      throw new Error('Set ADMIN_PASSWORD to a value of at least 12 characters in the environment.');
    }
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/ecommerce');
    const email = process.env.ADMIN_EMAIL || 'admin@example.local';
    const existingAdmin = await Admin.findOne({ email });
    if (existingAdmin) {
      console.log(`Admin account ${email} already exists; leaving it unchanged.`);
      return;
    }
    const admin = new Admin({
      name: process.env.ADMIN_NAME || 'SecureCommerce Administrator',
      email,
      password: process.env.ADMIN_PASSWORD,
      role: 'superadmin',
      permissions: { canResetPasswords: true, canManageUsers: true, canManageSellers: true, canManageProducts: true, canViewReports: true },
    });
    await admin.save();
    console.log(`Initial admin created: ${email}`);
    console.log('Change the initial password before exposing this application to the internet.');
  } catch (error) {
    console.error('Admin initialization failed:', error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
};

createDefaultAdmin();
