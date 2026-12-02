/**
 * Idempotent Sales Module Seeder
 *
 * Seeds initial commission slabs and demo staff accounts for each of the 5 roles:
 * - Partner (sales_partner)
 * - Coordinator (sales_coordinator)
 * - Manager (sales_manager)
 * - Finance (sales_finance)
 * - Super Admin (sales_super_admin)
 *
 * Usage:
 *   npm run seed:sales
 */

import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import config from '../../config/index.js';
import User from '../user/user.model.js';
import {
  SalesProfile,
  SalesCommissionSlab,
} from './sales.model.js';

const DEMO_PASSWORD = 'Password123!';

const DEFAULT_SLABS = [
  {
    slabName: 'Standard Dental Referral',
    serviceCategory: 'Dental Care',
    rewardType: 'fixed',
    amount: 500,
    effectiveFrom: new Date('2024-01-01'),
    isActive: true,
  },
  {
    slabName: 'Cardiology Specialist Referral',
    serviceCategory: 'Cardiology',
    rewardType: 'fixed',
    amount: 800,
    effectiveFrom: new Date('2024-01-01'),
    isActive: true,
  },
  {
    slabName: 'General Consultation Referral',
    serviceCategory: 'General Medicine',
    rewardType: 'fixed',
    amount: 300,
    effectiveFrom: new Date('2024-01-01'),
    isActive: true,
  },
  {
    slabName: 'Orthopedic Surgery Referral',
    serviceCategory: 'Orthopedics',
    rewardType: 'fixed',
    amount: 1500,
    effectiveFrom: new Date('2024-01-01'),
    isActive: true,
  },
  {
    slabName: 'Full Health Checkup Package',
    serviceCategory: 'Diagnostics',
    rewardType: 'fixed',
    amount: 450,
    effectiveFrom: new Date('2024-01-01'),
    isActive: true,
  },
];

const DEMO_USERS = [
  {
    email: 'superadmin@knockmedic.com',
    fullName: 'Sales Super Admin',
    role: 'sales_super_admin',
    employeeCode: 'KM-ADM-000001',
    phone: '+919999000001',
    territory: 'All Regions',
  },
  {
    email: 'manager@knockmedic.com',
    fullName: 'Vikram Mehta',
    role: 'sales_manager',
    employeeCode: 'KM-MGR-000001',
    phone: '+919999000002',
    territory: 'Mumbai South',
  },
  {
    email: 'coordinator@knockmedic.com',
    fullName: 'Priya Sharma',
    role: 'sales_coordinator',
    employeeCode: 'KM-CRD-000001',
    phone: '+919999000003',
    territory: 'Mumbai South',
  },
  {
    email: 'finance@knockmedic.com',
    fullName: 'Sunil Rao',
    role: 'sales_finance',
    employeeCode: 'KM-FIN-000001',
    phone: '+919999000004',
    territory: 'Finance Operations',
  },
  {
    email: 'partner@knockmedic.com',
    fullName: 'Amit Patel',
    role: 'sales_partner',
    employeeCode: 'KM-PTR-000001',
    phone: '+919999000005',
    territory: 'Mumbai South',
    bankDetails: {
      accountHolderName: 'Amit Patel',
      accountNumber: '912345678901',
      ifscCode: 'HDFC0001234',
      bankName: 'HDFC Bank',
      upiId: 'amit.patel@okaxis',
      verified: true,
    },
  },
];

async function seedSales() {
  console.log('[Sales Seed] Connecting to MongoDB...');
  await mongoose.connect(config.mongo.uri);
  console.log('[Sales Seed] Connected to database.');

  try {
    // Drop legacy non-sparse firebaseUid index if present and rebuild
    try {
      const indexes = await User.collection.indexes();
      const fbIndex = indexes.find(idx => idx.name === 'firebaseUid_1');
      if (fbIndex && !fbIndex.sparse) {
        console.log('[Sales Seed] Dropping legacy non-sparse firebaseUid_1 index...');
        await User.collection.dropIndex('firebaseUid_1');
        await User.syncIndexes();
      }
    } catch (e) {
      // Ignore if index doesn't exist
    }

    // 1. Seed Commission Slabs
    console.log('[Sales Seed] Checking commission slabs...');
    for (const slabData of DEFAULT_SLABS) {
      const existing = await SalesCommissionSlab.findOne({
        slabName: slabData.slabName,
      });
      if (!existing) {
        await SalesCommissionSlab.create(slabData);
        console.log(`[Sales Seed] Created slab: ${slabData.slabName} (₹${slabData.amount})`);
      }
    }

    // 2. Hash password once for all demo users
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(DEMO_PASSWORD, salt);

    // 3. Seed Users & Sales Profiles
    console.log('[Sales Seed] Seeding demo accounts for 5 roles...');
    let managerProfile = null;

    for (const userData of DEMO_USERS) {
      let user = await User.findOne({ email: userData.email.toLowerCase() });

      if (!user) {
        user = await User.create({
          name: userData.fullName,
          email: userData.email.toLowerCase(),
          phone: userData.phone,
          role: userData.role,
          authProvider: 'sales',
          password: hashedPassword,
          isProfileComplete: true,
        });
        console.log(`[Sales Seed] Created user: ${userData.email} (${userData.role})`);
      } else {
        user.role = userData.role;
        user.authProvider = 'sales';
        user.password = hashedPassword;
        await user.save();
        console.log(`[Sales Seed] Updated user password/role for: ${userData.email}`);
      }

      let profile = await SalesProfile.findOne({ userId: user._id });
      if (!profile) {
        profile = await SalesProfile.create({
          userId: user._id,
          role: userData.role,
          employeeCode: userData.employeeCode,
          fullName: userData.fullName,
          phone: userData.phone,
          email: userData.email.toLowerCase(),
          territory: userData.territory,
          status: 'active',
          managerId: userData.role === 'sales_partner' || userData.role === 'sales_coordinator' ? managerProfile?._id : null,
          bankDetails: userData.bankDetails || {},
        });
        console.log(`[Sales Seed] Created profile for: ${userData.fullName} (${userData.employeeCode})`);
      } else {
        profile.role = userData.role;
        profile.employeeCode = userData.employeeCode;
        profile.status = 'active';
        profile.fullName = userData.fullName;
        profile.phone = userData.phone;
        profile.email = userData.email.toLowerCase();
        profile.territory = userData.territory;
        if (userData.bankDetails) profile.bankDetails = userData.bankDetails;
        if (managerProfile && (userData.role === 'sales_partner' || userData.role === 'sales_coordinator')) {
          profile.managerId = managerProfile._id;
        }
        await profile.save();
        console.log(`[Sales Seed] Updated profile for: ${userData.fullName}`);
      }

      if (userData.role === 'sales_manager') {
        managerProfile = profile;
      }
    }

    console.log('\n======================================================');
    console.log('✓ Sales Module Seed Completed Successfully!');
    console.log('======================================================');
    console.log('Available Demo Accounts (Password: Password123!):');
    console.log('  1. Super Admin: superadmin@knockmedic.com');
    console.log('  2. Manager:     manager@knockmedic.com');
    console.log('  3. Coordinator: coordinator@knockmedic.com');
    console.log('  4. Finance:     finance@knockmedic.com');
    console.log('  5. Partner:     partner@knockmedic.com');
    console.log('======================================================\n');
  } catch (err) {
    console.error('[Sales Seed] Error during seeding:', err);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('[Sales Seed] Database disconnected.');
  }
}

seedSales();
