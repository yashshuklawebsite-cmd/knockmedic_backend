import PDFDocument from 'pdfkit';
import { uploadBufferToCloudinary } from '../../config/cloudinary.js';

const NAVY = '#0a2540';
const PRIMARY = '#0057ce';
const GREY = '#475569';

const renderBuffer = (withdrawal, payeeName) =>
  new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fillColor(PRIMARY).fontSize(22).text('KnockMedic');
      doc.fillColor(GREY).fontSize(11).text('Withdrawal Receipt');
      doc.moveTo(50, doc.y + 8).lineTo(545, doc.y + 8).strokeColor('#e2e8f0').stroke();
      doc.moveDown(1.2);

      const row = (label, value) => {
        doc.fillColor(GREY).fontSize(10).text(label, 50, doc.y, { continued: true, width: 200 });
        doc.fillColor(NAVY).fontSize(11).text(`  ${value}`);
        doc.moveDown(0.4);
      };

      row('Receipt No', String(withdrawal._id));
      row('Payee', payeeName || '-');
      row('Amount', `INR ${Number(withdrawal.amount).toLocaleString('en-IN')}`);
      row('Status', 'Credited');
      row('Requested on', new Date(withdrawal.createdAt).toLocaleString('en-IN'));
      if (withdrawal.creditedAt) row('Credited on', new Date(withdrawal.creditedAt).toLocaleString('en-IN'));
      if (withdrawal.bank?.accountNumberMasked) {
        row('Bank account', withdrawal.bank.accountNumberMasked);
        if (withdrawal.bank.ifsc) row('IFSC', withdrawal.bank.ifsc);
        if (withdrawal.bank.accountHolderName) row('Account holder', withdrawal.bank.accountHolderName);
      }

      doc.moveDown(2);
      doc.fillColor(GREY).fontSize(9).text('This is a system-generated receipt for a KnockMedic wallet withdrawal.', { align: 'center' });
      doc.end();
    } catch (e) {
      reject(e);
    }
  });

// Generate the invoice PDF and upload to Cloudinary; returns the secure URL.
export const generateWithdrawalInvoice = async (withdrawal, payeeName) => {
  const buffer = await renderBuffer(withdrawal, payeeName);
  const uploaded = await uploadBufferToCloudinary(buffer, {
    folder: `knockmedic/withdrawals/${withdrawal.ownerType}/${withdrawal.ownerId}`,
    filename: `withdrawal-${withdrawal._id}.pdf`,
    mimetype: 'application/pdf',
  });
  return uploaded.secure_url;
};
