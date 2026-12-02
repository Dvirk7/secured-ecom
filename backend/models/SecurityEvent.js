import mongoose from 'mongoose';

const securityEventSchema = new mongoose.Schema({
  timestamp: { type: Date, default: Date.now },
  level: { type: String, enum: ['INFO', 'WARN', 'CRITICAL'], default: 'INFO', index: true },
  event: { type: String, required: true, index: true },
  requestId: String,
  ip: { type: String, index: true },
  method: String,
  path: String,
  userAgent: String,
  userId: { type: String, index: true },
  role: String,
  message: String,
  meta: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { versionKey: false });

securityEventSchema.index({ timestamp: -1, level: 1 });
securityEventSchema.index({ timestamp: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });
securityEventSchema.index({ ip: 1, timestamp: -1 });

export default mongoose.models.SecurityEvent || mongoose.model('SecurityEvent', securityEventSchema);
