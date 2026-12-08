import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
export async function GET(){try{await connectDB();await mongoose.connection.db?.admin().ping();return NextResponse.json({success:true,message:"MongoDB is reachable.",database:mongoose.connection.name})}catch(error){console.error("Health check failed:",error);return NextResponse.json({success:false,message:"MongoDB connection failed. Check MONGODB_URI and Atlas network access."},{status:503})}}
