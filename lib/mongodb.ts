import mongoose from "mongoose";
interface MongooseCache { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null }
declare global { var mongooseCache: MongooseCache | undefined }
const cached = global.mongooseCache ?? (global.mongooseCache = { conn: null, promise: null });
export async function connectDB() {
  if (cached.conn) return cached.conn;
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is missing from .env.local");
  if (!cached.promise) cached.promise = mongoose.connect(uri, { maxPoolSize: 20, serverSelectionTimeoutMS: 8000 });
  try { cached.conn = await cached.promise; } catch (error) { cached.promise = null; throw error; }
  return cached.conn;
}
