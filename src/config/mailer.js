import { Resend } from 'resend';
import config from './index.js';
import { ApiError } from '../utils/apiError.js';

let resendClient = null;

const getResendClient = () => {
  if (!config.resend?.apiKey) {
    throw new ApiError(503, 'Email service not configured. Set RESEND_API_KEY.');
  }
  if (!resendClient) {
    resendClient = new Resend(config.resend.apiKey);
  }
  return resendClient;
};

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));

export const sendCampConfirmationEmail = async ({ name, email, amountPaid, couponUsed }) => {
  const resend = getResendClient();
  const safeName = escapeHtml(name);
  const safeAmount = escapeHtml(amountPaid);
  const discount = couponUsed
    ? `<tr><td style="padding:6px 0;color:#666;font-size:14px;">Coupon Discount</td><td style="padding:6px 0;text-align:right;color:#16a34a;font-size:14px;font-weight:600;">- ₹50</td></tr>`
    : '';

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F0F4F0;font-family:-apple-system,BlinkMacSystemFont,'Inter',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 20px;">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:white;border-radius:20px;overflow:hidden;box-shadow:0 8px 40px rgba(0,0,0,0.08);">
        
        <!-- Header -->
        <tr><td style="background:linear-gradient(135deg,#0D3D2B,#1a5c40);padding:32px;text-align:center;">
          <div style="font-size:22px;font-weight:800;color:white;letter-spacing:-0.5px;">KnockMedic</div>
          <div style="font-size:12px;color:rgba(255,255,255,0.6);margin-top:4px;letter-spacing:0.5px;">INDIA'S 24/7 CONNECTED HEALTHCARE NETWORK</div>
          <div style="margin-top:20px;display:inline-block;background:rgba(74,222,128,0.15);border:1px solid rgba(74,222,128,0.3);border-radius:20px;padding:6px 16px;">
            <span style="color:#4ade80;font-size:12px;font-weight:700;">✓ PAYMENT CONFIRMED</span>
          </div>
        </td></tr>

        <!-- Greeting -->
        <tr><td style="padding:32px 32px 0;">
          <div style="font-size:22px;font-weight:800;color:#0D1A12;letter-spacing:-0.4px;">You're registered, ${safeName}!</div>
          <div style="font-size:14px;color:#666;margin-top:8px;line-height:1.6;">Your spot at the Heart & Bone Health Screening Camp is confirmed. See the details below.</div>
        </td></tr>

        <!-- Ticket Card -->
        <tr><td style="padding:20px 32px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAF8;border-radius:14px;border:1px solid #e8f0ea;overflow:hidden;">
            <tr><td style="padding:6px 16px;background:#0D3D2B;">
              <span style="font-size:10px;font-weight:700;color:white;letter-spacing:1px;">❤ HEALTH SCREENING PASS</span>
            </td></tr>
            <tr><td style="padding:20px;">
              <div style="font-size:18px;font-weight:800;color:#0D1A12;letter-spacing:-0.3px;">Heart & Bone Health Screening Camp</div>
              <div style="font-size:12px;color:#888;margin-top:2px;">By KnockMedic+ & Atrius Cardiac Care</div>
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;">
                <tr>
                  <td width="50%" style="padding-right:8px;">
                    <div style="background:white;border-radius:8px;padding:12px;border:1px solid #e8f0ea;">
                      <div style="font-size:9px;font-weight:700;color:#999;letter-spacing:0.5px;text-transform:uppercase;">Date</div>
                      <div style="font-size:13px;font-weight:600;color:#111;margin-top:3px;">Sunday, 6 Dec 2026</div>
                    </div>
                  </td>
                  <td width="50%">
                    <div style="background:white;border-radius:8px;padding:12px;border:1px solid #e8f0ea;">
                      <div style="font-size:9px;font-weight:700;color:#999;letter-spacing:0.5px;text-transform:uppercase;">Time</div>
                      <div style="font-size:13px;font-weight:600;color:#111;margin-top:3px;">10:00 AM onwards</div>
                    </div>
                  </td>
                </tr>
                <tr><td colspan="2" style="padding-top:8px;">
                  <div style="background:white;border-radius:8px;padding:12px;border:1px solid #e8f0ea;">
                    <div style="font-size:9px;font-weight:700;color:#999;letter-spacing:0.5px;text-transform:uppercase;">Venue</div>
                    <div style="font-size:13px;font-weight:600;color:#111;margin-top:3px;">The Pavilion Club, Smartworld Gems, Sector 89, Gurgaon</div>
                  </div>
                </td></tr>
              </table>
            </td></tr>
          </table>
        </td></tr>

        <!-- What's Included -->
        <tr><td style="padding:0 32px;">
          <div style="font-size:11px;font-weight:700;color:#0D3D2B;letter-spacing:0.5px;text-transform:uppercase;margin-bottom:10px;">What's Included</div>
          <table width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td width="50%" style="font-size:13px;color:#444;padding:4px 0;">✅ Cardiologist Consultation</td>
              <td width="50%" style="font-size:13px;color:#444;padding:4px 0;">✅ Orthopedist Consultation</td>
            </tr>
            <tr>
              <td style="font-size:13px;color:#444;padding:4px 0;">✅ 12-Lead ECG Screening</td>
              <td style="font-size:13px;color:#444;padding:4px 0;">✅ Blood Pressure Check</td>
            </tr>
            <tr>
              <td style="font-size:13px;color:#444;padding:4px 0;">✅ Total Cholesterol Panel</td>
              <td style="font-size:13px;color:#444;padding:4px 0;">✅ Bone Density (BMD) Scan</td>
            </tr>
          </table>
        </td></tr>

        <!-- Payment Summary -->
        <tr><td style="padding:20px 32px;">
          <div style="background:#F8FAF8;border-radius:12px;padding:16px;border:1px solid #e8f0ea;">
            <div style="font-size:11px;font-weight:700;color:#0D3D2B;letter-spacing:0.5px;text-transform:uppercase;margin-bottom:10px;">Payment Summary</div>
            <table width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding:6px 0;color:#666;font-size:14px;">Camp Registration Fee</td>
                <td style="padding:6px 0;text-align:right;color:#111;font-size:14px;">₹299</td>
              </tr>
              ${discount}
              <tr><td colspan="2" style="border-top:1px solid #e5e7eb;padding-top:10px;"></td></tr>
              <tr>
                <td style="font-size:15px;font-weight:700;color:#0D1A12;">Total Paid</td>
                <td style="text-align:right;font-size:15px;font-weight:800;color:#0D3D2B;">₹${safeAmount}</td>
              </tr>
            </table>
          </div>
        </td></tr>

        <!-- Footer -->
        <tr><td style="padding:24px 32px 32px;text-align:center;border-top:1px solid #f0f0f0;margin-top:8px;">
          <div style="font-size:12px;color:#999;line-height:1.6;">Questions? Contact us at <a href="mailto:support@knockmedic.com" style="color:#0D3D2B;text-decoration:none;font-weight:600;">support@knockmedic.com</a></div>
          <div style="font-size:11px;color:#bbb;margin-top:8px;">© 2026 KnockMedic · Your Health, Our Priority</div>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const result = await resend.emails.send({
    from: 'KnockMedic <noreply@knockmedic.com>',
    to: email,
    subject: '✅ Registration Confirmed — Heart & Bone Camp, 6 Dec',
    html,
  });

  if (result?.error) {
    throw new ApiError(502, result.error.message || 'Failed to send confirmation email');
  }

  return result;
};
