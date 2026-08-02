import Prescription from './prescription.model.js';
import Doctor from '../doctor/doctor.model.js';
import Appointment from '../appointment/appointment.model.js';
import { ApiError, sendSuccess } from '../../utils/apiError.js';
import asyncHandler from '../../utils/asyncHandler.js';
import { uploadBufferToCloudinary } from '../../config/cloudinary.js';
import { renderPrescriptionPdf } from './prescription.pdf.js';

const myDoctor = async (userId) => {
  const doctor = await Doctor.findOne({ userId }).lean();
  if (!doctor) throw ApiError.notFound('Doctor profile not found');
  return doctor;
};

// POST /api/v1/prescriptions/doctor — write a prescription for an appointment's patient.
export const createDoctorPrescription = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const { appointmentId, diagnosis, medicines, advice, followUpDate } = req.body;

  const appt = await Appointment.findOne({ _id: appointmentId, doctorId: doctor._id }).lean();
  if (!appt) throw ApiError.notFound('Appointment not found');

  const prescription = await Prescription.create({
    userId: appt.userId,
    appointmentId: appt._id,
    doctorId: doctor._id,
    doctorName: doctor.name,
    specialization: doctor.specialization,
    patient: { name: appt.patient?.name, age: appt.patient?.age, gender: appt.patient?.gender },
    diagnosis,
    medicines,
    advice,
    followUpDate: followUpDate ? new Date(followUpDate) : null,
    source: 'appointment',
  });

  return sendSuccess(res, { statusCode: 201, message: 'Prescription saved', data: { prescription } });
});

// GET /api/v1/prescriptions/doctor?appointmentId=&patientUserId= — prescriptions this doctor wrote.
export const listDoctorPrescriptions = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const filter = { doctorId: doctor._id };
  if (req.query.appointmentId) filter.appointmentId = req.query.appointmentId;
  if (req.query.patientUserId) filter.userId = req.query.patientUserId;

  const prescriptions = await Prescription.find(filter).sort({ createdAt: -1 }).limit(50).lean();
  return sendSuccess(res, { data: { prescriptions } });
});

// POST /api/v1/prescriptions/:id/pdf — generate a PDF, store on Cloudinary, return URL.
export const generatePrescriptionPdf = asyncHandler(async (req, res) => {
  const doctor = await myDoctor(req.user._id);
  const rx = await Prescription.findOne({ _id: req.params.id, doctorId: doctor._id });
  if (!rx) throw ApiError.notFound('Prescription not found');

  const buffer = await renderPrescriptionPdf(rx.toObject(), doctor);
  const uploaded = await uploadBufferToCloudinary(buffer, {
    folder: `knockmedic/prescriptions/pdf/${rx.userId}`,
    filename: `prescription-${rx._id}.pdf`,
    mimetype: 'application/pdf',
  });

  rx.file = {
    url: uploaded.secure_url,
    publicId: uploaded.public_id,
    resourceType: uploaded.resource_type,
    format: 'pdf',
    sizeBytes: uploaded.bytes || buffer.length,
  };
  await rx.save();

  return sendSuccess(res, { message: 'PDF generated', data: { url: uploaded.secure_url } });
});
