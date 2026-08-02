/**
 * Idempotent lab seeder. Tagged with `LAB-SEED-` registration numbers so the
 * script wipes and re-inserts only its own data on every run.
 *
 * Usage:  npm run seed:labs
 */
import mongoose from 'mongoose';
import config from '../../config/index.js';
import Lab from './lab.model.js';

const SEED_PREFIX = 'LAB-SEED-';

const CITY = {
  Mumbai:    [72.8777, 19.0760],
  Delhi:     [77.2090, 28.6139],
  Bangalore: [77.5946, 12.9716],
  Pune:      [73.8567, 18.5204],
  Hyderabad: [78.4867, 17.3850],
};

// Common test catalog reused (with slight price variation) across seed labs.
const baseTests = () => ([
  { name: 'Complete Blood Count (CBC)',       category: 'Blood',     price: 350, discountedPrice: 250, fastingRequired: false, reportTimeHours: 12 },
  { name: 'Lipid Profile',                    category: 'Cardiology',price: 700, discountedPrice: 499, fastingRequired: true,  reportTimeHours: 24 },
  { name: 'HbA1c (Diabetes)',                 category: 'Diabetes',  price: 600, discountedPrice: 450, fastingRequired: false, reportTimeHours: 24 },
  { name: 'Thyroid Profile (T3 T4 TSH)',      category: 'Thyroid',   price: 650, discountedPrice: 499, fastingRequired: false, reportTimeHours: 24 },
  { name: 'Liver Function Test (LFT)',        category: 'Liver',     price: 800, discountedPrice: 599, fastingRequired: true,  reportTimeHours: 24 },
  { name: 'Kidney Function Test (KFT)',       category: 'Kidney',    price: 800, discountedPrice: 599, fastingRequired: true,  reportTimeHours: 24 },
  { name: 'Vitamin D (25-OH)',                category: 'Vitamin',   price: 1500,discountedPrice: 999, fastingRequired: false, reportTimeHours: 48 },
  { name: 'Full Body Checkup (Basic)',        category: 'Full Body Checkup', price: 2500, discountedPrice: 1499, fastingRequired: true, reportTimeHours: 48 },
  { name: 'RT-PCR COVID-19',                  category: 'COVID-19',  price: 700, discountedPrice: 499, fastingRequired: false, reportTimeHours: 24, sampleType: 'Swab' },
  { name: 'Urine Routine',                    category: 'Urine',     price: 200, discountedPrice: 150, fastingRequired: false, reportTimeHours: 12, sampleType: 'Urine' },
]);

const SEED_LABS = [
  { name: 'MedLife Diagnostics',     type: 'Diagnostic Lab', city: 'Mumbai',    phone: '+912250000001', email: 'care@medlife.test', accreditations: ['NABL', 'ISO'], homeCollectionAvailable: true,  homeCollectionCharge: 100, averageRating: 4.6, totalReviews: 870 },
  { name: 'Apollo Pathology Centre', type: 'Pathology',      city: 'Delhi',     phone: '+911150000002', email: 'lab@apollopath.test', accreditations: ['NABL', 'CAP'], homeCollectionAvailable: true,  homeCollectionCharge: 0,   averageRating: 4.8, totalReviews: 1520 },
  { name: 'HealthScan Imaging',      type: 'Radiology',      city: 'Bangalore', phone: '+918050000003', email: 'info@healthscan.test', accreditations: ['NABL'],        homeCollectionAvailable: false, homeCollectionCharge: 0,   averageRating: 4.4, totalReviews: 430 },
  { name: 'Sunrise Collection Lab',  type: 'Collection Center', city: 'Pune',   phone: '+912050000004', email: 'hello@sunriselab.test', accreditations: ['NABL'],        homeCollectionAvailable: true,  homeCollectionCharge: 50,  averageRating: 4.5, totalReviews: 360 },
  { name: 'Thyrocare Express',       type: 'Diagnostic Lab', city: 'Hyderabad', phone: '+914050000005', email: 'support@thyroexp.test', accreditations: ['NABL', 'ISO'], homeCollectionAvailable: true,  homeCollectionCharge: 0,   averageRating: 4.7, totalReviews: 990 },
  { name: 'CityCare Multi-Modality', type: 'Multi-Modality', city: 'Mumbai',    phone: '+912250000006', email: 'care@citycarelab.test', accreditations: ['NABL', 'CAP'], homeCollectionAvailable: true,  homeCollectionCharge: 120, averageRating: 4.3, totalReviews: 280 },
];

const buildLab = (l, i) => {
  const coords = CITY[l.city] || [0, 0];
  // Radiology/imaging centres don't do home collection of blood tests.
  const tests = baseTests().map((t) => ({
    ...t,
    homeCollectionAvailable: l.homeCollectionAvailable && t.sampleType !== 'Swab',
  }));
  return {
    name: l.name,
    type: l.type,
    description: `${l.name} — accredited diagnostics with accurate reports and timely service.`,
    registrationNumber: `${SEED_PREFIX}${String(i + 1).padStart(3, '0')}`,
    accreditations: l.accreditations,
    phone: l.phone,
    email: l.email,
    address: { city: l.city, state: '', pincode: '' },
    location: { type: 'Point', coordinates: coords },
    homeCollectionAvailable: l.homeCollectionAvailable,
    homeCollectionCharge: l.homeCollectionCharge,
    timings: { is24x7: false, open: '07:00', close: '21:00' },
    tests,
    averageRating: l.averageRating,
    totalReviews: l.totalReviews,
    isVerified: true,
    verifiedAt: new Date(),
    isActive: true,
  };
};

const run = async () => {
  await mongoose.connect(config.mongo.uri);
  console.log('Connected to MongoDB');

  const removed = await Lab.deleteMany({ registrationNumber: { $regex: `^${SEED_PREFIX}` } });
  const created = await Lab.insertMany(SEED_LABS.map(buildLab));

  console.log(`Removed ${removed.deletedCount} old seed lab(s), inserted ${created.length} new.`);
  await mongoose.disconnect();
  console.log('Done.');
};

run().catch(async (err) => {
  console.error('Seed failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
