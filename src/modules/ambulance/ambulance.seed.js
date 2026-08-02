/**
 * Idempotent ambulance fleet seeder. Vehicles are scattered ~0.5–3 km around
 * each city centre so "nearby" + live tracking produce realistic movement.
 *
 * Usage:  npm run seed:ambulance
 */
import mongoose from 'mongoose';
import config from '../../config/index.js';
import AmbulanceProvider, { AMBULANCE_TYPES } from './ambulanceProvider.model.js';

const SEED_PREFIX = 'AMB-SEED-';

const CITY = {
  Mumbai:    [72.8777, 19.0760],
  Noida:     [28.6186, 77.4202],
  Bangalore: [77.5946, 12.9716],
  Pune:      [73.8567, 18.5204],
  Hyderabad: [78.4867, 17.3850],
};

const SERVICES = ['LifeLine', 'RedCross', 'MediRush', 'CarePoint', 'Rapid Response', 'City Aid'];
const DRIVERS  = ['Ramesh Kumar', 'Suresh Patil', 'Imran Khan', 'Vijay Singh', 'Anil Yadav', 'Manoj Das'];

// Jitter a coordinate by up to ~±3 km (≈0.03°).
const jitter = (v) => v + (Math.random() - 0.5) * 0.06;

const buildFleet = () => {
  const docs = [];
  let n = 0;
  for (const [city, [lng, lat]] of Object.entries(CITY)) {
    // 3 ambulances per city
    for (let i = 0; i < 3; i++) {
      const type = AMBULANCE_TYPES[(n) % AMBULANCE_TYPES.length];
      docs.push({
        name:          `${SERVICES[n % SERVICES.length]} Ambulance`,
        vehicleNumber: `KA${String(10 + n).padStart(2, '0')}AB${String(1000 + n)}`,
        type,
        driverName:    DRIVERS[n % DRIVERS.length],
        driverPhone:   `+9198${String(70000000 + n).padStart(8, '0')}`,
        dispatchPhone: '108',
        city,
        location: { type: 'Point', coordinates: [jitter(lng), jitter(lat)] },
        equipment: type === 'ICU'
          ? ['Oxygen', 'Ventilator', 'Defibrillator', 'Monitor']
          : type === 'Advanced Life Support'
            ? ['Oxygen', 'Defibrillator', 'Monitor']
            : ['Oxygen', 'First Aid'],
        baseFare:  type === 'ICU' ? 1500 : type === 'Advanced Life Support' ? 1000 : 500,
        perKmRate: type === 'ICU' ? 40 : 25,
        rating:    Number((4 + Math.random()).toFixed(1)),
        registrationNumber: `${SEED_PREFIX}${String(n + 1).padStart(3, '0')}`,
        isAvailable: true,
        isActive: true,
      });
      n++;
    }
  }
  return docs;
};

const run = async () => {
  await mongoose.connect(config.mongo.uri);
  console.log('Connected to MongoDB');

  const removed = await AmbulanceProvider.deleteMany({ registrationNumber: { $regex: `^${SEED_PREFIX}` } });
  const created = await AmbulanceProvider.insertMany(buildFleet());

  console.log(`Removed ${removed.deletedCount} old seed ambulance(s), inserted ${created.length} new.`);
  await mongoose.disconnect();
  console.log('Done.');
};

run().catch(async (err) => {
  console.error('Seed failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
