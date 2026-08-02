import PDFDocument from 'pdfkit';

const NAVY = '#0a2540';
const PRIMARY = '#0057ce';
const GREY = '#475569';

// Render a structured prescription to a PDF Buffer.
export const renderPrescriptionPdf = (rx, doctor) =>
  new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // Header
      doc.fillColor(PRIMARY).fontSize(22).text('KnockMedic', { continued: false });
      doc.moveDown(0.2);
      doc.fillColor(NAVY).fontSize(13).text(rx.doctorName || doctor?.name || 'Doctor');
      if (rx.specialization) doc.fillColor(GREY).fontSize(10).text(rx.specialization);
      if (doctor?.medicalRegistrationNumber) doc.fillColor(GREY).fontSize(9).text(`Reg. No: ${doctor.medicalRegistrationNumber}`);
      doc.moveTo(50, doc.y + 8).lineTo(545, doc.y + 8).strokeColor('#e2e8f0').stroke();
      doc.moveDown(1);

      // Patient + date
      const dateStr = new Date(rx.date || rx.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      doc.fillColor(NAVY).fontSize(11).text(`Patient: ${rx.patient?.name || '-'}`, { continued: true });
      const meta = [rx.patient?.age ? `${rx.patient.age}y` : null, rx.patient?.gender].filter(Boolean).join(', ');
      doc.fillColor(GREY).text(meta ? `   (${meta})` : '');
      doc.fillColor(GREY).fontSize(10).text(`Date: ${dateStr}`);
      doc.moveDown(0.8);

      if (rx.diagnosis) {
        doc.fillColor(NAVY).fontSize(11).text('Diagnosis', { underline: true });
        doc.fillColor(GREY).fontSize(10).text(rx.diagnosis);
        doc.moveDown(0.6);
      }

      // Medicines
      doc.fillColor(NAVY).fontSize(12).text('Rx', { underline: true });
      doc.moveDown(0.3);
      (rx.medicines || []).forEach((m, i) => {
        doc.fillColor(NAVY).fontSize(11).text(`${i + 1}. ${m.name}`, { continued: false });
        const parts = [m.dosage, m.frequency, m.duration].filter(Boolean).join('  ·  ');
        if (parts) doc.fillColor(GREY).fontSize(10).text(`     ${parts}`);
        if (m.instructions) doc.fillColor(GREY).fontSize(9).text(`     (${m.instructions})`);
        doc.moveDown(0.3);
      });

      if (rx.advice) {
        doc.moveDown(0.5);
        doc.fillColor(NAVY).fontSize(11).text('Advice', { underline: true });
        doc.fillColor(GREY).fontSize(10).text(rx.advice);
      }
      if (rx.followUpDate) {
        doc.moveDown(0.5);
        const f = new Date(rx.followUpDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
        doc.fillColor(NAVY).fontSize(10).text(`Follow-up: ${f}`);
      }

      doc.moveDown(2);
      doc.fillColor(GREY).fontSize(9).text('This is a digitally generated prescription via KnockMedic.', { align: 'center' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
