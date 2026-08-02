/**
 * Idempotent hospital seeder.
 *
 * Each seeded hospital is tagged with a `HOSP-SEED-` registration number so the
 * script can safely wipe and re-insert only its own data on every run.
 *
 * Usage:  npm run seed:hospitals
 */
import mongoose from 'mongoose';
import config from '../../config/index.js';
import Hospital from './hospital.model.js';

const SEED_PREFIX = 'HOSP-SEED-';

const CITY = {
  Mumbai:    [72.8777, 19.0760],
  Delhi:     [77.2090, 28.6139],
  Bangalore: [77.5946, 12.9716],
  Pune:      [73.8567, 18.5204],
  Hyderabad: [78.4867, 17.3850],
};

const SEED_HOSPITALS = [
  {
    name: 'Sunrise Multispecialty Hospital', type: 'Multispecialty', city: 'Mumbai',
    description: '300-bed tertiary care hospital with 24x7 emergency and trauma services.',
    specialties: ['Cardiology', 'Neurology', 'Orthopedics', 'Oncology', 'Nephrology'],
    phone: '+912240000001', email: 'care@sunrisehosp.test',
    emergencyAvailable: true, ambulanceAvailable: true, bedCount: 300, icuBeds: 45,
    facilities: ['ICU', 'Blood Bank', 'Pharmacy', 'MRI', 'CT Scan', 'Lab', 'Parking'],
    insuranceAccepted: ['Star Health', 'HDFC Ergo', 'ICICI Lombard'],
    timings: { is24x7: true }, averageRating: 4.6, totalReviews: 1240,
  },
  {
    name: 'Apollo Care Super Specialty', type: 'Super Specialty', city: 'Delhi',
    description: 'Quaternary care centre specialising in cardiac sciences and transplants.',
    specialties: ['Cardiac Surgery', 'Nephrology', 'Gastroenterology', 'Urology'],
    phone: '+911140000002', email: 'info@apollocare.test',
    emergencyAvailable: true, ambulanceAvailable: true, bedCount: 450, icuBeds: 70,
    facilities: ['ICU', 'Cath Lab', 'Blood Bank', 'Pharmacy', 'MRI', 'PET Scan', 'Cafeteria'],
    insuranceAccepted: ['Star Health', 'Niva Bupa', 'Care Health'],
    timings: { is24x7: true }, averageRating: 4.8, totalReviews: 2110,
  },
  {
    name: 'CityLife General Hospital', type: 'General', city: 'Bangalore',
    description: 'Community general hospital offering affordable primary and secondary care.',
    specialties: ['General Medicine', 'Pediatrics', 'Orthopedics', 'ENT'],
    phone: '+918040000003', email: 'contact@citylife.test',
    emergencyAvailable: true, ambulanceAvailable: false, bedCount: 120, icuBeds: 15,
    facilities: ['Pharmacy', 'Lab', 'X-Ray', 'Parking'],
    insuranceAccepted: ['Star Health', 'Reliance Health'],
    timings: { is24x7: false, open: '08:00', close: '22:00' }, averageRating: 4.3, totalReviews: 560,
  },
  {
    name: 'Little Angels Maternity & Childcare', type: 'Maternity', city: 'Pune',
    description: 'Dedicated maternity and neonatal care with Level-III NICU.',
    specialties: ['Obstetrics', 'Gynecology', 'Neonatology', 'Pediatrics'],
    phone: '+912040000004', email: 'hello@littleangels.test',
    emergencyAvailable: true, ambulanceAvailable: true, bedCount: 80, icuBeds: 20,
    facilities: ['NICU', 'Labour Suite', 'Pharmacy', 'Lab', 'Cafeteria'],
    insuranceAccepted: ['HDFC Ergo', 'Care Health'],
    timings: { is24x7: true }, averageRating: 4.7, totalReviews: 690,
  },
  {
    name: 'Drishti Eye Care Centre', type: 'Eye Care', city: 'Hyderabad',
    description: 'Specialised ophthalmology hospital for cataract, LASIK and retina care.',
    specialties: ['Ophthalmology', 'Retina', 'Cornea', 'Glaucoma'],
    phone: '+914040000005', email: 'care@drishtieye.test',
    emergencyAvailable: false, ambulanceAvailable: false, bedCount: 40, icuBeds: 4,
    facilities: ['Operation Theatre', 'Pharmacy', 'Optical Shop', 'Parking'],
    insuranceAccepted: ['Star Health'],
    timings: { is24x7: false, open: '09:00', close: '19:00' }, averageRating: 4.5, totalReviews: 410,
  },
  {
    name: 'Smile Dental Hospital', type: 'Dental', city: 'Mumbai',
    description: 'Full-service dental hospital with implants, orthodontics and oral surgery.',
    specialties: ['Orthodontics', 'Endodontics', 'Oral Surgery', 'Implantology'],
    phone: '+912240000006', email: 'appointments@smiledental.test',
    emergencyAvailable: false, ambulanceAvailable: false, bedCount: 12, icuBeds: 0,
    facilities: ['Dental Lab', 'Pharmacy', 'X-Ray', 'Parking'],
    insuranceAccepted: ['Niva Bupa'],
    timings: { is24x7: false, open: '10:00', close: '20:00' }, averageRating: 4.4, totalReviews: 230,
  },
  {
    name: 'Government City Hospital', type: 'Government', city: 'Delhi',
    description: 'Public hospital providing subsidised multispecialty care and emergency services.',
    specialties: ['General Medicine', 'Surgery', 'Pediatrics', 'Orthopedics', 'Cardiology'],
    phone: '+911140000007', email: 'admin@govcityhosp.test',
    emergencyAvailable: true, ambulanceAvailable: true, bedCount: 600, icuBeds: 50,
    facilities: ['ICU', 'Blood Bank', 'Pharmacy', 'Lab', 'X-Ray', 'CT Scan'],
    insuranceAccepted: ['Ayushman Bharat', 'CGHS'],
    timings: { is24x7: true }, averageRating: 4.0, totalReviews: 980,
  },
  {
    name: 'Sahyadri Trust Hospital', type: 'Trust', city: 'Pune',
    description: 'Charitable trust hospital focused on accessible quality healthcare.',
    specialties: ['General Medicine', 'Nephrology', 'Oncology', 'Orthopedics'],
    phone: '+912040000008', email: 'care@sahyadritrust.test',
    emergencyAvailable: true, ambulanceAvailable: true, bedCount: 220, icuBeds: 30,
    facilities: ['ICU', 'Dialysis', 'Blood Bank', 'Pharmacy', 'Lab', 'MRI'],
    insuranceAccepted: ['Star Health', 'Ayushman Bharat'],
    timings: { is24x7: true }, averageRating: 4.2, totalReviews: 520,
  },
];

const buildHospital = (h, i) => {
  const coords = CITY[h.city] || [0, 0];
  return {
    name: h.name,
    type: h.type,
    description: h.description,
    specialties: h.specialties,
    registrationNumber: `${SEED_PREFIX}${String(i + 1).padStart(3, '0')}`,
    phone: h.phone,
    email: h.email,
    address: { city: h.city, state: '', pincode: '' },
    location: { type: 'Point', coordinates: coords },
    emergencyAvailable: h.emergencyAvailable,
    ambulanceAvailable: h.ambulanceAvailable,
    bedCount: h.bedCount,
    icuBeds: h.icuBeds,
    facilities: h.facilities,
    insuranceAccepted: h.insuranceAccepted,
    timings: h.timings,
    averageRating: h.averageRating,
    totalReviews: h.totalReviews,
    isVerified: true,
    verifiedAt: new Date(),
    isActive: true,
  };
};

const run = async () => {
  await mongoose.connect(config.mongo.uri);
  console.log('Connected to MongoDB');

  const removed = await Hospital.deleteMany({
    registrationNumber: { $regex: `^${SEED_PREFIX}` },
  });

  const docs = SEED_HOSPITALS.map(buildHospital);
  const created = await Hospital.insertMany(docs);

  console.log(`Removed ${removed.deletedCount} old seed hospital(s), inserted ${created.length} new.`);
  await mongoose.disconnect();
  console.log('Done.');
};

run().catch(async (err) => {
  console.error('Seed failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
