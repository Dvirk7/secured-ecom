import mongoose from 'mongoose';

const ipBlockSchema = new mongoose.Schema({
  ip: { type: String, required: true, unique: true, trim: true, index: true },
  reason: { type: String, required: true, trim: true, maxlength: 240 },
  source: { type: String, enum: ['manual', 'automated'], default: 'manual' },
  active: { type: Boolean, default: true, index: true },
  createdBy: { type: String, default: null },
  lastBlockedAt: { type: Date, default: Date.now },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: String, default: null },
  revokeReason: { type: String, default: null, maxlength: 240 },
  expiresAt: { type: Date, default: null, index: true },
}, { timestamps: true, versionKey: false });

ipBlockSchema.index({ active: 1, expiresAt: 1 });
export default mongoose.models.IpBlock || mongoose.model('IpBlock', ipBlockSchema);
