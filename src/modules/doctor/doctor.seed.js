/**
 * Idempotent doctor seeder.
 *
 * Usage:  npm run seed:doctors
 */
import mongoose from 'mongoose';
import config from '../../config/index.js';
import Doctor from './doctor.model.js';

const SEED_PREFIX = 'KM-SEED-';

const CITY = {
  Mumbai:    [72.8777, 19.0760],
  Delhi:     [77.2090, 28.6139],
  Bangalore: [77.5946, 12.9716],
  Pune:      [73.8567, 18.5204],
  Hyderabad: [78.4867, 17.3850],
};

const SEED_DOCTORS = [
  {
    name: 'Dr. Aarav Mehta', email: 'aarav.mehta@knockmedic.test', phone: '+919800000001',
    specialization: 'Cardiologist', qualifications: ['MBBS', 'MD', 'DM (Cardiology)'],
    experience: 14, languages: ['English', 'Hindi', 'Marathi'],
    about: 'Interventional cardiologist focused on preventive heart care and complex angioplasty.',
    clinicName: 'HeartFirst Clinic', city: 'Mumbai',
    fees: { clinic: 800, video: 600, emergency: 1500 },
    consultationModes: { clinic: true, video: true, emergency: false },
    // Mon–Fri 9 AM–1 PM clinic, 3 PM–7 PM video
    workingHours: { start: '09:00', end: '19:00', breakStart: '13:00', breakEnd: '15:00' },
    workingDays: [1, 2, 3, 4, 5],   // Mon–Fri (0=Sun)
    averageRating: 4.8, totalReviews: 212, totalAppointments: 3400,
  },
  {
    name: 'Dr. Isha Verma', email: 'isha.verma@knockmedic.test', phone: '+919800000002',
    specialization: 'Dermatologist', qualifications: ['MBBS', 'MD (Dermatology)'],
    experience: 9, languages: ['English', 'Hindi'],
    about: 'Clinical and cosmetic dermatology, acne, pigmentation and laser treatments.',
    clinicName: 'GlowSkin Centre', city: 'Delhi',
    fees: { clinic: 700, video: 500, emergency: 0 },
    consultationModes: { clinic: true, video: true, emergency: false },
    workingHours: { start: '10:00', end: '18:00', breakStart: '13:30', breakEnd: '14:30' },
    workingDays: [1, 2, 3, 4, 5, 6],   // Mon–Sat
    averageRating: 4.6, totalReviews: 158, totalAppointments: 2100,
  },
  {
    name: 'Dr. Rohan Nair', email: 'rohan.nair@knockmedic.test', phone: '+919800000003',
    specialization: 'General Physician', qualifications: ['MBBS', 'MD (General Medicine)'],
    experience: 11, languages: ['English', 'Malayalam', 'Kannada'],
    about: 'Family medicine, chronic disease management and routine health check-ups.',
    clinicName: 'CityCare Polyclinic', city: 'Bangalore',
    fees: { clinic: 500, video: 400, emergency: 1000 },
    consultationModes: { clinic: true, video: true, emergency: true },
    workingHours: { start: '08:00', end: '20:00', breakStart: '14:00', breakEnd: '15:00' },
    workingDays: [0, 1, 2, 3, 4, 5, 6],   // All week
    averageRating: 4.7, totalReviews: 301, totalAppointments: 5200,
  },
  {
    name: 'Dr. Sneha Kulkarni', email: 'sneha.kulkarni@knockmedic.test', phone: '+919800000004',
    specialization: 'Pediatrician', qualifications: ['MBBS', 'DCH', 'MD (Pediatrics)'],
    experience: 13, languages: ['English', 'Hindi', 'Marathi'],
    about: 'Newborn care, childhood immunisation and developmental paediatrics.',
    clinicName: 'Little Steps Childrens Clinic', city: 'Pune',
    fees: { clinic: 650, video: 500, emergency: 1200 },
    consultationModes: { clinic: true, video: true, emergency: true },
    workingHours: { start: '09:00', end: '17:00', breakStart: '13:00', breakEnd: '14:00' },
    workingDays: [1, 2, 3, 4, 5, 6],
    averageRating: 4.9, totalReviews: 240, totalAppointments: 3900,
  },
  {
    name: 'Dr. Vikram Reddy', email: 'vikram.reddy@knockmedic.test', phone: '+919800000005',
    specialization: 'Orthopedist', qualifications: ['MBBS', 'MS (Orthopaedics)'],
    experience: 17, languages: ['English', 'Telugu', 'Hindi'],
    about: 'Joint replacement, sports injuries and arthroscopic surgery.',
    clinicName: 'BoneJoint Care', city: 'Hyderabad',
    fees: { clinic: 900, video: 700, emergency: 1800 },
    consultationModes: { clinic: true, video: false, emergency: false },
    workingHours: { start: '09:00', end: '14:00', breakStart: null, breakEnd: null },
    workingDays: [1, 2, 4, 5, 6],   // Mon, Tue, Thu, Fri, Sat
    averageRating: 4.5, totalReviews: 176, totalAppointments: 2800,
  },
  {
    name: 'Dr. Ananya Iyer', email: 'ananya.iyer@knockmedic.test', phone: '+919800000006',
    specialization: 'Gynecologist', qualifications: ['MBBS', 'MS (Obstetrics & Gynaecology)'],
    experience: 12, languages: ['English', 'Tamil', 'Hindi'],
    about: 'Womens health, pregnancy care and minimally invasive gynaec surgery.',
    clinicName: 'Aarogya Womens Clinic', city: 'Bangalore',
    fees: { clinic: 750, video: 600, emergency: 1500 },
    consultationModes: { clinic: true, video: true, emergency: false },
    workingHours: { start: '10:00', end: '19:00', breakStart: '13:00', breakEnd: '14:30' },
    workingDays: [1, 2, 3, 4, 5, 6],
    averageRating: 4.8, totalReviews: 268, totalAppointments: 4100,
  },
  {
    name: 'Dr. Karthik Menon', email: 'karthik.menon@knockmedic.test', phone: '+919800000007',
    specialization: 'Neurologist', qualifications: ['MBBS', 'MD', 'DM (Neurology)'],
    experience: 16, languages: ['English', 'Hindi'],
    about: 'Headache, epilepsy, stroke care and movement disorders.',
    clinicName: 'NeuroLife Centre', city: 'Delhi',
    fees: { clinic: 1000, video: 800, emergency: 2000 },
    consultationModes: { clinic: true, video: true, emergency: false },
    workingHours: { start: '11:00', end: '18:00', breakStart: '14:00', breakEnd: '15:00' },
    workingDays: [1, 2, 3, 4, 5],
    averageRating: 4.6, totalReviews: 142, totalAppointments: 1900,
  },
  {
    name: 'Dr. Priya Sharma', email: 'priya.sharma@knockmedic.test', phone: '+919800000008',
    specialization: 'Psychiatrist', qualifications: ['MBBS', 'MD (Psychiatry)'],
    experience: 10, languages: ['English', 'Hindi'],
    about: 'Anxiety, depression, sleep disorders and counselling-led psychiatry.',
    clinicName: 'MindWell Clinic', city: 'Mumbai',
    fees: { clinic: 850, video: 700, emergency: 0 },
    consultationModes: { clinic: true, video: true, emergency: false },
    workingHours: { start: '09:00', end: '17:00', breakStart: '13:00', breakEnd: '14:00' },
    workingDays: [1, 2, 3, 4, 5],
    averageRating: 4.9, totalReviews: 199, totalAppointments: 2600,
  },
];

const buildDoctor = (d, i) => {
  const coords = CITY[d.city] || [0, 0];
  return {
    userId:                    new mongoose.Types.ObjectId(),
    name:                      d.name,
    email:                     d.email,
    phone:                     d.phone,
    specialization:            d.specialization,
    qualifications:            d.qualifications,
    experience:                d.experience,
    languages:                 d.languages,
    about:                     d.about,
    medicalRegistrationNumber: `${SEED_PREFIX}${String(i + 1).padStart(3, '0')}`,
    isVerified:                true,
    verifiedAt:                new Date(),
    clinicName:                d.clinicName,
    clinicAddress:             { city: d.city, state: '', pincode: '' },
    location:                  { type: 'Point', coordinates: coords },
    fees:                      d.fees,
    consultationModes:         d.consultationModes,
    workingHours:              d.workingHours,
    workingDays:               d.workingDays,
    isActive:                  true,
    acceptingAppointments:     true,
    averageRating:             d.averageRating,
    totalReviews:              d.totalReviews,
    totalAppointments:         d.totalAppointments,
  };
};

const run = async () => {
  await mongoose.connect(config.mongo.uri);
  console.log('Connected to MongoDB');

  const removed = await Doctor.deleteMany({
    medicalRegistrationNumber: { $regex: `^${SEED_PREFIX}` },
  });

  const docs    = SEED_DOCTORS.map(buildDoctor);
  const created = await Doctor.insertMany(docs);

  console.log(`Removed ${removed.deletedCount} old seed doctor(s), inserted ${created.length} new.`);
  await mongoose.disconnect();
  console.log('Done.');
};

run().catch(async (err) => {
  console.error('Seed failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});