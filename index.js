var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// server/index.ts
import "dotenv/config";
import express3 from "express";

// server/routes.ts
import { createServer } from "http";
import express from "express";
import session from "express-session";
import QRCode from "qrcode";
import multer from "multer";
import path from "path";
import fs from "fs";
import { z as z2 } from "zod";

// server/mongodb.ts
import { MongoClient } from "mongodb";
import { nanoid } from "nanoid";
var MONGODB_URI = process.env.MONGODB_URI;
var DATABASE_NAME = process.env.DATABASE_NAME || "event_registration";
if (!MONGODB_URI) {
  throw new Error("MONGODB_URI environment variable is required. Please set it in your environment or .env file.");
}
var client;
var db;
async function connectToDatabase() {
  if (!client) {
    try {
      console.log("\u{1F504} Connecting to MongoDB...");
      console.log("\u{1F4CD} URI:", MONGODB_URI.replace(/\/\/([^:]+):([^@]+)@/, "//$1:****@"));
      console.log("\u{1F4E6} Database:", DATABASE_NAME);
      client = new MongoClient(MONGODB_URI);
      await client.connect();
      db = client.db(DATABASE_NAME);
      await db.collection("registrations").createIndex({ email: 1 });
      await db.collection("registrations").createIndex({ status: 1 });
      await db.collection("registrations").createIndex({ formId: 1 });
      await db.collection("scan_history").createIndex({ ticketId: 1 });
      await db.collection("event_forms").createIndex({ isPublished: 1 });
      await db.collection("event_forms").createIndex({ id: 1 });
      console.log("\u2705 Connected to MongoDB successfully!");
    } catch (error) {
      console.error("\u274C MongoDB connection error:", error);
      throw error;
    }
  }
  return db;
}
var TicketDatabase = class {
  async getDb() {
    if (!db) {
      await connectToDatabase();
    }
    return db;
  }
  generateTicketId() {
    return `REG${String(Math.floor(Math.random() * 9e3) + 1e3).padStart(4, "0")}`;
  }
  async createRegistration(data) {
    const database = await this.getDb();
    const id = this.generateTicketId();
    const groupSize = data.groupSize || 1;
    const maxScans = groupSize * 1;
    const registration = {
      id,
      name: data.name || "",
      email: data.email || "",
      phone: data.phone || "",
      organization: data.organization || "",
      groupSize,
      scans: 0,
      maxScans,
      hasQR: false,
      qrCodeData: null,
      status: "pending",
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      formId: data.formId || null,
      customFieldData: data.customFieldData || {},
      teamMembers: data.teamMembers || []
    };
    await database.collection("registrations").insertOne(registration);
    return registration;
  }
  async getRegistration(id) {
    const database = await this.getDb();
    const registration = await database.collection("registrations").findOne({ id });
    return registration;
  }
  async getAllRegistrations(limit, offset) {
    const database = await this.getDb();
    let query = database.collection("registrations").find({}).sort({ createdAt: -1 });
    if (offset !== void 0) {
      query = query.skip(offset);
    }
    if (limit !== void 0) {
      query = query.limit(limit);
    }
    return await query.toArray();
  }
  async getRegistrationsCount() {
    const database = await this.getDb();
    return await database.collection("registrations").countDocuments();
  }
  async getRegistrationsByFormId(formId, limit, offset) {
    const database = await this.getDb();
    let query = database.collection("registrations").find({ formId }).sort({ createdAt: -1 });
    if (offset !== void 0) {
      query = query.skip(offset);
    }
    if (limit !== void 0) {
      query = query.limit(limit);
    }
    return await query.toArray();
  }
  async getRegistrationsByFormIdCount(formId) {
    const database = await this.getDb();
    return await database.collection("registrations").countDocuments({ formId });
  }
  async generateQRCode(id, qrCodeData) {
    const database = await this.getDb();
    const result = await database.collection("registrations").updateOne(
      { id, hasQR: false },
      { $set: { hasQR: true, qrCodeData, status: "active" } }
    );
    return result.modifiedCount > 0;
  }
  async verifyAndScan(ticketId) {
    const database = await this.getDb();
    const registration = await this.getRegistration(ticketId);
    if (!registration) {
      return {
        valid: false,
        message: "Invalid ticket ID. Registration not found."
      };
    }
    if (!registration.hasQR) {
      return {
        valid: false,
        registration,
        message: "QR code not generated for this registration."
      };
    }
    if (registration.scans > 0) {
      await this.addScanHistory(ticketId, false);
      return {
        valid: false,
        registration,
        message: "Already scanned. Entry already recorded."
      };
    }
    await database.collection("registrations").updateOne(
      { id: ticketId },
      { $set: { scans: 1, status: "checked-in" } }
    );
    await this.addScanHistory(ticketId, true);
    const updatedReg = await this.getRegistration(ticketId);
    return {
      valid: true,
      registration: updatedReg,
      message: "Entry granted. Successfully checked in."
    };
  }
  async addScanHistory(ticketId, valid) {
    const database = await this.getDb();
    const id = nanoid();
    await database.collection("scan_history").insertOne({
      id,
      ticketId,
      scannedAt: (/* @__PURE__ */ new Date()).toISOString(),
      valid
    });
  }
  async getScanHistory(ticketId) {
    const database = await this.getDb();
    return await database.collection("scan_history").find({ ticketId }).sort({ scannedAt: -1 }).toArray();
  }
  async getAllScanHistory() {
    const database = await this.getDb();
    return await database.collection("scan_history").find({}).sort({ scannedAt: -1 }).toArray();
  }
  async deleteRegistration(id) {
    const database = await this.getDb();
    await database.collection("scan_history").deleteMany({ ticketId: id });
    const result = await database.collection("registrations").deleteOne({ id });
    return result.deletedCount > 0;
  }
  async revokeQRCode(id) {
    const database = await this.getDb();
    const result = await database.collection("registrations").updateOne(
      { id },
      { $set: { hasQR: false, qrCodeData: null, status: "pending", scans: 0 } }
    );
    return result.modifiedCount > 0;
  }
  async updateRegistration(id, data) {
    const database = await this.getDb();
    const registration = await this.getRegistration(id);
    if (!registration) return false;
    const updates = {};
    if (data.name !== void 0) updates.name = data.name;
    if (data.email !== void 0) updates.email = data.email;
    if (data.phone !== void 0) updates.phone = data.phone;
    if (data.organization !== void 0) updates.organization = data.organization;
    if (data.groupSize !== void 0) {
      updates.groupSize = data.groupSize;
      updates.maxScans = data.groupSize * 1;
    }
    if (data.customFieldData !== void 0) updates.customFieldData = data.customFieldData;
    if (data.teamMembers !== void 0) updates.teamMembers = data.teamMembers;
    if (Object.keys(updates).length === 0) return false;
    const result = await database.collection("registrations").updateOne(
      { id },
      { $set: updates }
    );
    return result.modifiedCount > 0;
  }
  async getStats() {
    const database = await this.getDb();
    const totalRegistrations = await database.collection("registrations").countDocuments();
    const qrCodesGenerated = await database.collection("registrations").countDocuments({ hasQR: true });
    const totalEntriesResult = await database.collection("registrations").aggregate([
      { $group: { _id: null, total: { $sum: "$scans" } } }
    ]).toArray();
    const totalEntries = totalEntriesResult[0]?.total || 0;
    const activeRegistrations = await database.collection("registrations").countDocuments({ status: "checked-in" });
    return {
      totalRegistrations,
      qrCodesGenerated,
      totalEntries,
      activeRegistrations
    };
  }
  async getFormStats(formId) {
    const database = await this.getDb();
    const result = await database.collection("registrations").aggregate([
      { $match: { formId } },
      {
        $group: {
          _id: null,
          totalRegistrations: { $sum: 1 },
          qrCodesGenerated: { $sum: { $cond: ["$hasQR", 1, 0] } },
          totalEntries: { $sum: "$scans" },
          activeRegistrations: { $sum: { $cond: [{ $eq: ["$status", "checked-in"] }, 1, 0] } }
        }
      }
    ]).toArray();
    return result[0] || {
      totalRegistrations: 0,
      qrCodesGenerated: 0,
      totalEntries: 0,
      activeRegistrations: 0
    };
  }
  async createEventForm(data) {
    const database = await this.getDb();
    const maxIdDoc = await database.collection("event_forms").find({}).sort({ id: -1 }).limit(1).toArray();
    const nextId = maxIdDoc.length > 0 && maxIdDoc[0].id ? maxIdDoc[0].id + 1 : 1;
    const form = {
      id: nextId,
      title: data.title,
      subtitle: data.subtitle || null,
      heroImageUrl: data.heroImageUrl || null,
      backgroundImageUrl: data.backgroundImageUrl || null,
      watermarkUrl: data.watermarkUrl || null,
      logoUrl: data.logoUrl || null,
      customLinks: data.customLinks || [],
      description: data.description || null,
      customFields: data.customFields || [],
      baseFields: data.baseFields || void 0,
      successMessage: data.successMessage || null,
      successTitle: data.successTitle || null,
      isPublished: false,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const result = await database.collection("event_forms").insertOne(form);
    return await database.collection("event_forms").findOne({ _id: result.insertedId });
  }
  async getEventForm(id) {
    const database = await this.getDb();
    return await database.collection("event_forms").findOne({ id });
  }
  async getPublishedForm() {
    const database = await this.getDb();
    return await database.collection("event_forms").find({ isPublished: true }).sort({ updatedAt: -1 }).limit(1).toArray().then((forms) => forms[0] || null);
  }
  async getAllEventForms() {
    const database = await this.getDb();
    return await database.collection("event_forms").find({}).sort({ updatedAt: -1 }).toArray();
  }
  async updateEventForm(id, data) {
    const database = await this.getDb();
    const updates = {};
    if (data.title !== void 0) updates.title = data.title;
    if (data.subtitle !== void 0) updates.subtitle = data.subtitle || null;
    if (data.heroImageUrl !== void 0) updates.heroImageUrl = data.heroImageUrl || null;
    if (data.backgroundImageUrl !== void 0) updates.backgroundImageUrl = data.backgroundImageUrl || null;
    if (data.watermarkUrl !== void 0) updates.watermarkUrl = data.watermarkUrl || null;
    if (data.logoUrl !== void 0) updates.logoUrl = data.logoUrl || null;
    if (data.customLinks !== void 0) updates.customLinks = data.customLinks;
    if (data.description !== void 0) updates.description = data.description || null;
    if (data.customFields !== void 0) updates.customFields = data.customFields;
    if (data.baseFields !== void 0) updates.baseFields = data.baseFields;
    if (data.successMessage !== void 0) updates.successMessage = data.successMessage || null;
    if (data.successTitle !== void 0) updates.successTitle = data.successTitle || null;
    if (Object.keys(updates).length === 0) return false;
    updates.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    const result = await database.collection("event_forms").updateOne(
      { id },
      { $set: updates }
    );
    return result.modifiedCount > 0;
  }
  async publishEventForm(id) {
    const database = await this.getDb();
    console.log("\u{1F4E2} Publishing form with ID:", id);
    const formExists = await database.collection("event_forms").findOne({ id });
    if (!formExists) {
      console.error("\u274C Form not found with ID:", id);
      throw new Error(`Form with ID ${id} not found`);
    }
    await database.collection("event_forms").updateMany({}, { $set: { isPublished: false } });
    console.log("\u{1F4E2} Unpublished all other forms");
    const result = await database.collection("event_forms").updateOne(
      { id },
      { $set: { isPublished: true, updatedAt: (/* @__PURE__ */ new Date()).toISOString() } }
    );
    console.log("\u{1F4E2} Publish result:", {
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount
    });
    if (result.matchedCount === 0) {
      throw new Error(`Form with ID ${id} not found`);
    }
    return result.modifiedCount > 0 || result.matchedCount > 0;
  }
  async unpublishEventForm(id) {
    const database = await this.getDb();
    console.log("\u{1F4E2} Unpublishing form with ID:", id);
    const formExists = await database.collection("event_forms").findOne({ id });
    if (!formExists) {
      console.error("\u274C Form not found with ID:", id);
      throw new Error(`Form with ID ${id} not found`);
    }
    const result = await database.collection("event_forms").updateOne(
      { id },
      { $set: { isPublished: false, updatedAt: (/* @__PURE__ */ new Date()).toISOString() } }
    );
    console.log("\u{1F4E2} Unpublish result:", {
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount
    });
    if (result.matchedCount === 0) {
      throw new Error(`Form with ID ${id} not found`);
    }
    return result.modifiedCount > 0 || result.matchedCount > 0;
  }
  async deleteEventForm(id) {
    const database = await this.getDb();
    const result = await database.collection("event_forms").deleteOne({ id });
    return result.deletedCount > 0;
  }
  exportToCSV(registrations) {
    const allCustomFieldKeys = /* @__PURE__ */ new Set();
    registrations.forEach((r) => {
      if (r.customFieldData && Object.keys(r.customFieldData).length > 0) {
        Object.keys(r.customFieldData).forEach((key) => allCustomFieldKeys.add(key));
      }
    });
    const headers = ["ID", "Name", "Email", "Phone", "Organization", "Group Size", "Scans", "Max Scans", "Has QR", "Status", "Created At", "Team Members", ...Array.from(allCustomFieldKeys)];
    const rows = registrations.map((r) => {
      const teamMembersStr = r.teamMembers && r.teamMembers.length > 0 ? r.teamMembers.map((m) => `${m.name} (${m.email || "N/A"})`).join("; ") : "";
      const baseRow = [
        r.id,
        r.name,
        r.email,
        r.phone,
        r.organization,
        r.groupSize.toString(),
        r.scans.toString(),
        r.maxScans.toString(),
        r.hasQR ? "Yes" : "No",
        r.status,
        r.createdAt,
        teamMembersStr
      ];
      const customFieldValues = Array.from(allCustomFieldKeys).map((key) => {
        return r.customFieldData && r.customFieldData[key] || "";
      });
      return [...baseRow, ...customFieldValues];
    });
    const csvContent = [
      headers.join(","),
      ...rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
    ].join("\n");
    return csvContent;
  }
  async exportToPDF(registrations) {
    const PDFDocument = __require("pdfkit");
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    return new Promise((resolve, reject) => {
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
      doc.fontSize(20).text("Event Registration Report", { align: "center" });
      doc.moveDown();
      doc.fontSize(12).text(`Generated: ${(/* @__PURE__ */ new Date()).toLocaleString()}`, { align: "center" });
      doc.moveDown(2);
      doc.fontSize(14).text("Summary", { underline: true });
      doc.moveDown(0.5);
      doc.fontSize(11);
      doc.text(`Total Registrations: ${registrations.length}`);
      doc.text(`QR Codes Generated: ${registrations.filter((r) => r.hasQR).length}`);
      doc.text(`Total Check-ins: ${registrations.filter((r) => r.status === "checked-in").length}`);
      doc.moveDown(2);
      doc.fontSize(14).text("Registrations", { underline: true });
      doc.moveDown(0.5);
      registrations.forEach((reg, index) => {
        if (index > 0) doc.moveDown(1);
        doc.fontSize(11);
        doc.text(`${index + 1}. ${reg.name} (${reg.id})`);
        doc.fontSize(9);
        doc.text(`   Email: ${reg.email}`);
        doc.text(`   Phone: ${reg.phone}`);
        doc.text(`   Organization: ${reg.organization}`);
        doc.text(`   Group Size: ${reg.groupSize} | Scans: ${reg.scans}/${reg.maxScans} | Status: ${reg.status}`);
        if (reg.teamMembers && reg.teamMembers.length > 0) {
          doc.text(`   Team Members:`);
          reg.teamMembers.forEach((member, idx) => {
            doc.text(`     ${idx + 1}. ${member.name}${member.email ? ` (${member.email})` : ""}${member.phone ? ` - ${member.phone}` : ""}`);
          });
        }
        if (reg.customFieldData && Object.keys(reg.customFieldData).length > 0) {
          Object.entries(reg.customFieldData).forEach(([key, value]) => {
            const displayValue = String(value).startsWith("/attached_assets/") ? `[Photo: ${value}]` : value;
            doc.text(`   ${key}: ${displayValue}`);
          });
        }
      });
      doc.end();
    });
  }
  exportToExcel(registrations) {
    const XLSX = __require("xlsx");
    const rows = registrations.map((r) => {
      const teamMembersStr = r.teamMembers && r.teamMembers.length > 0 ? r.teamMembers.map((m) => `${m.name}${m.email ? ` (${m.email})` : ""}${m.phone ? ` - ${m.phone}` : ""}`).join("; ") : "";
      const row = {
        ID: r.id,
        Name: r.name,
        Email: r.email,
        Phone: r.phone,
        Organization: r.organization,
        "Group Size": r.groupSize,
        "Scans Used": r.scans,
        "Max Scans": r.maxScans,
        "Has QR": r.hasQR ? "Yes" : "No",
        Status: r.status,
        "Created At": r.createdAt,
        "Team Members": teamMembersStr
      };
      if (r.customFieldData && Object.keys(r.customFieldData).length > 0) {
        Object.entries(r.customFieldData).forEach(([key, value]) => {
          row[key] = value;
        });
      }
      return row;
    });
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Registrations");
    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  }
};
var ticketDb = new TicketDatabase();
async function cleanupInvalidForms() {
  try {
    await connectToDatabase();
    const formsCollection = db.collection("event_forms");
    const result = await formsCollection.deleteMany({
      $or: [
        { id: { $exists: false } },
        { id: { $type: "string" } },
        { id: null }
      ]
    });
    if (result.deletedCount > 0) {
      console.log(`\u{1F9F9} Cleaned up ${result.deletedCount} invalid form(s)`);
    }
  } catch (error) {
    console.error("\u274C Error cleaning up invalid forms:", error);
  }
}

// server/storage.ts
var storage = ticketDb;

// shared/schema.ts
import { z } from "zod";
var teamMemberSchema = z.object({
  name: z.string().min(1, "Member name is required"),
  email: z.string().email("Invalid email").optional(),
  phone: z.string().optional()
});
var insertRegistrationSchema = z.object({
  name: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  organization: z.string().optional(),
  groupSize: z.number().min(1).max(4).optional(),
  formId: z.number().nullable().optional(),
  customFieldData: z.record(z.string()).optional(),
  teamMembers: z.array(teamMemberSchema).optional()
});
var adminLoginSchema = z.object({
  password: z.string().min(1, "Password is required")
});
var customFieldSchema = z.object({
  id: z.string(),
  type: z.enum(["text", "email", "phone", "url", "textarea", "photo", "payment"]),
  label: z.string().min(1, "Label is required"),
  placeholder: z.string().optional(),
  required: z.boolean().default(false),
  paymentUrl: z.string().optional(),
  // For payment link field - allow any string, validate as URL in form builder
  helpText: z.string().optional()
});
var baseFieldConfigSchema = z.object({
  label: z.string().min(1, "Label is required"),
  placeholder: z.string().optional(),
  required: z.boolean().default(true),
  enabled: z.boolean().default(true),
  maxTeamMembers: z.number().min(1).max(20).optional(),
  helpText: z.string().optional(),
  memberNameLabel: z.string().optional(),
  memberNamePlaceholder: z.string().optional(),
  memberEmailLabel: z.string().optional(),
  memberEmailPlaceholder: z.string().optional(),
  memberPhoneLabel: z.string().optional(),
  memberPhonePlaceholder: z.string().optional(),
  registrationFee: z.number().optional(),
  registrationFeeDescription: z.string().optional()
});
var eventFormSchema = z.object({
  title: z.string().min(1, "Title is required"),
  subtitle: z.string().optional(),
  heroImageUrl: z.string().optional(),
  backgroundImageUrl: z.string().optional(),
  watermarkUrl: z.string().optional(),
  logoUrl: z.string().optional(),
  customLinks: z.array(z.object({
    label: z.string(),
    url: z.string().url()
  })).optional(),
  description: z.string().optional(),
  customFields: z.array(customFieldSchema).optional(),
  baseFields: z.object({
    name: baseFieldConfigSchema.optional(),
    email: baseFieldConfigSchema.optional(),
    phone: baseFieldConfigSchema.optional(),
    organization: baseFieldConfigSchema.optional(),
    groupSize: baseFieldConfigSchema.optional(),
    teamMembers: baseFieldConfigSchema.optional()
  }).optional(),
  successMessage: z.string().optional(),
  successTitle: z.string().optional()
});

// server/routes.ts
import { stringify } from "csv-stringify/sync";

// server/email.ts
import nodemailer from "nodemailer";
var EMAIL_USER = process.env.EMAIL_USER || "";
var EMAIL_PASS = process.env.EMAIL_PASS || "";
var EMAIL_FROM = process.env.EMAIL_FROM || "noreply@event.com";
var SITE_URL = process.env.SITE_URL || "http://localhost:5000";
var transporter = nodemailer.createTransport({
  service: "gmail",
  host: "smtp.gmail.com",
  port: 587,
  secure: false,
  // true for 465, false for other ports
  auth: {
    user: EMAIL_USER,
    pass: EMAIL_PASS
  },
  tls: {
    rejectUnauthorized: false
  }
});
console.log("\u{1F4E7} Email Service Configuration:");
console.log("- Service: Gmail");
console.log("- User:", EMAIL_USER || "NOT CONFIGURED");
console.log("- Password:", EMAIL_PASS ? "\u2705 SET (" + EMAIL_PASS.length + " chars)" : "\u274C NOT SET");
console.log("- From:", EMAIL_FROM);
async function sendQRCodeEmail(registration, qrCodeDataUrl, verificationUrl) {
  if (!EMAIL_USER || !EMAIL_PASS) {
    console.error("\u274C Email credentials not configured. Skipping email send.");
    console.error("EMAIL_USER:", EMAIL_USER);
    console.error("EMAIL_PASS:", EMAIL_PASS ? "SET" : "NOT SET");
    return false;
  }
  console.log("\u{1F4E7} Attempting to send email to:", registration.email);
  console.log("Using email config:", {
    user: EMAIL_USER,
    from: EMAIL_FROM,
    service: "gmail"
  });
  try {
    const base64Data = qrCodeDataUrl.replace(/^data:image\/png;base64,/, "");
    const imageBuffer = Buffer.from(base64Data, "base64");
    const mailOptions = {
      from: EMAIL_FROM,
      to: registration.email,
      subject: `Your Event QR Code - ${registration.id}`,
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <style>
            body {
              font-family: Arial, sans-serif;
              line-height: 1.6;
              color: #333;
            }
            .container {
              max-width: 600px;
              margin: 0 auto;
              padding: 20px;
            }
            .header {
              background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
              color: white;
              padding: 30px;
              text-align: center;
              border-radius: 10px 10px 0 0;
            }
            .content {
              background: #f9f9f9;
              padding: 30px;
              border-radius: 0 0 10px 10px;
            }
            .qr-code {
              text-align: center;
              margin: 30px 0;
              padding: 20px;
              background: white;
              border-radius: 10px;
            }
            .qr-code img {
              max-width: 300px;
              height: auto;
            }
            .info-box {
              background: white;
              padding: 20px;
              margin: 20px 0;
              border-left: 4px solid #667eea;
              border-radius: 5px;
            }
            .button {
              display: inline-block;
              padding: 12px 30px;
              background: #667eea;
              color: white;
              text-decoration: none;
              border-radius: 5px;
              margin: 10px 0;
            }
            .footer {
              text-align: center;
              margin-top: 30px;
              padding-top: 20px;
              border-top: 1px solid #ddd;
              color: #666;
              font-size: 12px;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <h1>Your Event Registration</h1>
              <p>Registration ID: ${registration.id}</p>
            </div>
            
            <div class="content">
              <h2>Hello ${registration.name}!</h2>
              
              <p>Thank you for registering for our event. Your QR code is ready!</p>
              
              <div class="info-box">
                <strong>Registration Details:</strong><br>
                Name: ${registration.name}<br>
                Email: ${registration.email}<br>
                Organization: ${registration.organization}<br>
                Group Size: ${registration.groupSize}<br>
                Registration ID: ${registration.id}
              </div>
              
              <div class="qr-code">
                <h3>Your QR Code</h3>
                <img src="cid:qrcode" alt="QR Code" />
                <p style="color: #666; font-size: 14px;">
                  \u{1F4E5} Download the attached QR code image or show it on your phone at the event
                </p>
              </div>
              
              <div style="text-align: center;">
                <a href="${verificationUrl}" class="button">View Your Registration</a>
              </div>
              
              <div class="info-box">
                <strong>Important:</strong><br>
                \u2022 Please save this email or take a screenshot of the QR code<br>
                \u2022 Show this QR code at the event entrance<br>
                \u2022 Your QR code can be scanned once for entry<br>
                \u2022 Keep your registration ID (${registration.id}) handy
              </div>
            </div>
            
            <div class="footer">
              <p>This is an automated email. Please do not reply to this message.</p>
              <p>If you have any questions, please contact the event organizers.</p>
            </div>
          </div>
        </body>
        </html>
      `,
      attachments: [
        {
          filename: `QR-Code-${registration.id}.png`,
          content: imageBuffer,
          cid: "qrcode",
          // Referenced in HTML as <img src="cid:qrcode">
          contentType: "image/png"
        }
      ]
    };
    const info = await transporter.sendMail(mailOptions);
    console.log(`\u2705 QR code email sent successfully to ${registration.email}`);
    console.log("Message ID:", info.messageId);
    console.log("Response:", info.response);
    return true;
  } catch (error) {
    console.error("\u274C Error sending QR code email:");
    console.error("Error message:", error.message);
    console.error("Error code:", error.code);
    console.error("Full error:", error);
    return false;
  }
}
async function testEmailConnection() {
  if (!EMAIL_USER || !EMAIL_PASS) {
    console.error("\u274C Email credentials not configured");
    return false;
  }
  try {
    await transporter.verify();
    console.log("\u2705 Email server connection verified successfully");
    return true;
  } catch (error) {
    console.error("\u274C Email server connection failed:");
    console.error("Error:", error.message);
    return false;
  }
}
function isEmailConfigured() {
  return !!(EMAIL_USER && EMAIL_PASS);
}

// server/routes.ts
var ADMIN_PASSWORD = process.env.ADMIN_PASS || "eventadmin@1111";
var SITE_URL2 = process.env.SITE_URL || "http://localhost:5000";
var uploadDir = path.join(process.cwd(), "attached_assets", "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
var fileStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});
var upload = multer({
  storage: fileStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|webp/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    if (mimetype && extname) {
      return cb(null, true);
    }
    cb(new Error("Only image files are allowed"));
  }
});
async function registerRoutes(app2) {
  const isProduction = process.env.NODE_ENV === "production";
  if (isProduction) {
    const securityIssues = [];
    if (!process.env.ADMIN_PASS || process.env.ADMIN_PASS === "eventadmin@1111") {
      securityIssues.push("ADMIN_PASS is not set or using default value");
    }
    if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET === "event-registration-secret") {
      securityIssues.push("SESSION_SECRET is not set or using default value");
    }
    if (!process.env.SITE_URL) {
      securityIssues.push("SITE_URL is not set");
    }
    if (securityIssues.length > 0) {
      console.error("\n\u274C FATAL: Cannot start in production mode with insecure configuration!\n");
      securityIssues.forEach((issue) => console.error(`   - ${issue}`));
      console.error("\n\u{1F512} Required for production:");
      console.error("   - ADMIN_PASS: Set a strong unique password");
      console.error(`   - SESSION_SECRET: Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`);
      console.error("   - SITE_URL: Set your deployed URL\n");
      process.exit(1);
    }
  }
  const requiredEnvVars = ["SESSION_SECRET", "SITE_URL", "NODE_ENV", "ADMIN_PASS"];
  const missingVars = requiredEnvVars.filter((v) => !process.env[v]);
  if (!isProduction && missingVars.length > 0) {
    console.warn("\u26A0\uFE0F  WARNING: Missing environment variables:", missingVars.join(", "));
    console.warn("\u26A0\uFE0F  Using defaults for development. Set these for production!");
  }
  if (!isProduction && (process.env.SESSION_SECRET === "event-registration-secret" || !process.env.SESSION_SECRET)) {
    console.warn("\u26A0\uFE0F  WARNING: Using default SESSION_SECRET (development only)");
  }
  if (!isProduction && (process.env.ADMIN_PASS === "eventadmin@1111" || !process.env.ADMIN_PASS)) {
    console.warn("\u26A0\uFE0F  WARNING: Using default ADMIN_PASS (development only)");
  }
  if (!isProduction && process.env.SITE_URL?.startsWith("https://")) {
    console.warn('\u26A0\uFE0F  WARNING: HTTPS detected but NODE_ENV is not "production". Set NODE_ENV=production for proper cookie handling.');
  }
  app2.set("trust proxy", 1);
  app2.use("/attached_assets/uploads", express.static(uploadDir));
  app2.use(
    session({
      secret: process.env.SESSION_SECRET || "event-registration-secret",
      resave: false,
      saveUninitialized: false,
      proxy: true,
      // Required when behind a proxy
      cookie: {
        secure: isProduction,
        // Must be true in production for sameSite='none' to work
        httpOnly: true,
        sameSite: isProduction ? "none" : "lax",
        // 'none' required for cross-site HTTPS in production
        maxAge: 24 * 60 * 60 * 1e3
        // 24 hours
      }
    })
  );
  const requireAdmin = (req, res, next) => {
    if (!req.session.isAdmin) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    next();
  };
  app2.post("/api/register", express.json(), async (req, res) => {
    try {
      const validated = insertRegistrationSchema.parse(req.body);
      const publishedForm = await storage.getPublishedForm();
      const formId = publishedForm?.id || null;
      const registration = await storage.createRegistration({
        ...validated,
        formId
      });
      res.json(registration);
    } catch (error) {
      res.status(400).json({ error: error.message || "Invalid registration data" });
    }
  });
  app2.get("/api/verify", async (req, res) => {
    try {
      const ticketId = req.query.t;
      if (!ticketId) {
        return res.status(400).json({ error: "Ticket ID is required" });
      }
      const result = await storage.verifyAndScan(ticketId);
      res.json({
        valid: result.valid,
        message: result.message,
        registration: result.registration ? {
          id: result.registration.id,
          name: result.registration.name,
          organization: result.registration.organization,
          groupSize: result.registration.groupSize,
          scansUsed: result.registration.scans,
          maxScans: result.registration.maxScans
        } : void 0
      });
    } catch (error) {
      res.status(500).json({ error: error.message || "Verification failed" });
    }
  });
  app2.get("/api/published-form", async (req, res) => {
    try {
      console.log("\u{1F4CB} Fetching published form...");
      const form = await storage.getPublishedForm();
      console.log("\u{1F4CB} Published form result:", form ? `Found form ID ${form.id}` : "No published form");
      res.json(form);
    } catch (error) {
      console.error("\u274C Error fetching published form:", error);
      res.status(500).json({ error: error.message || "Failed to fetch published form" });
    }
  });
  app2.post("/api/admin/login", express.json(), async (req, res) => {
    try {
      const { password } = adminLoginSchema.parse(req.body);
      if (password === ADMIN_PASSWORD) {
        req.session.isAdmin = true;
        res.json({ success: true });
      } else {
        res.status(401).json({ error: "Invalid password" });
      }
    } catch (error) {
      res.status(400).json({ error: error.message || "Invalid request" });
    }
  });
  app2.post("/api/admin/logout", requireAdmin, async (req, res) => {
    req.session.destroy((err) => {
      if (err) {
        return res.status(500).json({ error: "Logout failed" });
      }
      res.json({ success: true });
    });
  });
  app2.get("/api/admin/test-email", requireAdmin, async (req, res) => {
    try {
      console.log("Testing email configuration...");
      const isWorking = await testEmailConnection();
      res.json({
        success: isWorking,
        configured: isEmailConfigured(),
        emailUser: process.env.EMAIL_USER || "NOT SET",
        message: isWorking ? "Email configuration is working!" : "Email configuration failed"
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  });
  app2.get("/api/admin/check", async (req, res) => {
    res.json({ isAdmin: req.session.isAdmin || false });
  });
  app2.get("/api/admin/registrations", requireAdmin, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const registrations = await storage.getAllRegistrations(limit, offset);
      const total = await storage.getRegistrationsCount();
      res.json({
        registrations,
        total,
        limit,
        offset
      });
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to fetch registrations" });
    }
  });
  app2.post("/api/admin/generate-qr/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const registration = await storage.getRegistration(id);
      if (!registration) {
        return res.status(404).json({ error: "Registration not found" });
      }
      if (registration.hasQR) {
        return res.status(400).json({ error: "QR code already generated for this registration" });
      }
      const verificationUrl = `${SITE_URL2}/verify?t=${id}`;
      const qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
        width: 400,
        margin: 2,
        errorCorrectionLevel: "M"
      });
      await storage.generateQRCode(id, qrCodeDataUrl);
      const updatedReg = await storage.getRegistration(id);
      let emailSent = false;
      let emailError = null;
      if (isEmailConfigured() && registration.email) {
        console.log("\u{1F504} Email is configured, attempting to send...");
        try {
          emailSent = await sendQRCodeEmail(registration, qrCodeDataUrl, verificationUrl);
          if (!emailSent) {
            emailError = "Email sending returned false - check server logs";
            console.error("\u274C Email sending failed - returned false");
          }
        } catch (error) {
          emailError = error.message;
          console.error("\u274C Email sending exception:", error);
        }
      } else {
        console.log("\u26A0\uFE0F Email not configured or no email address");
        console.log("isEmailConfigured:", isEmailConfigured());
        console.log("registration.email:", registration.email);
        emailError = "Email service not configured";
      }
      res.json({
        success: true,
        registration: updatedReg,
        qrCodeDataUrl,
        verificationUrl,
        emailSent,
        emailError
      });
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to generate QR code" });
    }
  });
  app2.get("/api/admin/stats", requireAdmin, async (req, res) => {
    try {
      const stats = await storage.getStats();
      res.json(stats);
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to fetch stats" });
    }
  });
  app2.delete("/api/admin/registrations/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const success = await storage.deleteRegistration(id);
      if (success) {
        res.json({ success: true, message: "Registration deleted successfully" });
      } else {
        res.status(404).json({ error: "Registration not found" });
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to delete registration" });
    }
  });
  app2.post("/api/admin/revoke-qr/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const success = await storage.revokeQRCode(id);
      if (success) {
        const updatedReg = await storage.getRegistration(id);
        res.json({ success: true, registration: updatedReg, message: "QR code revoked successfully" });
      } else {
        res.status(404).json({ error: "Registration not found" });
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to revoke QR code" });
    }
  });
  app2.put("/api/admin/registrations/:id", requireAdmin, express.json(), async (req, res) => {
    try {
      const { id } = req.params;
      const updateSchema = z2.object({
        name: z2.string().optional(),
        email: z2.string().email().optional(),
        phone: z2.string().optional(),
        organization: z2.string().optional(),
        groupSize: z2.number().int().positive().optional(),
        customFieldData: z2.record(z2.string()).optional(),
        teamMembers: z2.array(z2.object({
          name: z2.string().min(1, "Member name is required"),
          email: z2.string().email().optional().or(z2.literal("")),
          phone: z2.string().optional()
        })).optional()
      });
      const validatedData = updateSchema.parse(req.body);
      const success = await storage.updateRegistration(id, validatedData);
      if (success) {
        const updatedReg = await storage.getRegistration(id);
        res.json({ success: true, registration: updatedReg, message: "Registration updated successfully" });
      } else {
        res.status(404).json({ error: "Registration not found" });
      }
    } catch (error) {
      if (error.name === "ZodError") {
        return res.status(400).json({ error: "Invalid data format", details: error.errors });
      }
      res.status(500).json({ error: error.message || "Failed to update registration" });
    }
  });
  app2.get("/api/admin/forms/:formId/registrations", requireAdmin, async (req, res) => {
    try {
      const formId = parseInt(req.params.formId);
      const limit = req.query.limit ? parseInt(req.query.limit) : void 0;
      const offset = req.query.offset ? parseInt(req.query.offset) : void 0;
      const registrations = await storage.getRegistrationsByFormId(formId, limit, offset);
      const total = await storage.getRegistrationsByFormIdCount(formId);
      res.json({
        registrations,
        total,
        limit,
        offset
      });
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to fetch form registrations" });
    }
  });
  app2.get("/api/admin/forms/:formId/stats", requireAdmin, async (req, res) => {
    try {
      const formId = parseInt(req.params.formId);
      const stats = await storage.getFormStats(formId);
      res.json(stats);
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to fetch form stats" });
    }
  });
  app2.get("/api/admin/forms/:formId/export", requireAdmin, async (req, res) => {
    try {
      const formId = parseInt(req.params.formId);
      const format = req.query.format || "csv";
      const filter = req.query.filter || "all";
      let registrations = await storage.getRegistrationsByFormId(formId);
      if (filter === "active") {
        registrations = registrations.filter((r) => r.status === "active" || r.status === "checked-in");
      } else if (filter === "exhausted") {
        registrations = registrations.filter((r) => r.status === "exhausted");
      }
      if (format === "csv") {
        const csv = storage.exportToCSV(registrations);
        res.setHeader("Content-Type", "text/csv");
        res.setHeader("Content-Disposition", `attachment; filename=form-${formId}-registrations.csv`);
        res.send(csv);
      } else if (format === "json") {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Disposition", `attachment; filename=form-${formId}-registrations.json`);
        res.json(registrations);
      } else if (format === "pdf") {
        const pdf = await storage.exportToPDF(registrations);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename=form-${formId}-registrations.pdf`);
        res.send(pdf);
      } else if (format === "xlsx") {
        const excel = storage.exportToExcel(registrations);
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename=form-${formId}-registrations.xlsx`);
        res.send(excel);
      } else {
        res.status(400).json({ error: "Invalid format" });
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to export form data" });
    }
  });
  app2.get("/api/admin/export", requireAdmin, async (req, res) => {
    try {
      const format = req.query.format || "csv";
      const filter = req.query.filter || "all";
      let registrations = await storage.getAllRegistrations();
      switch (filter) {
        case "active":
          registrations = registrations.filter((r) => r.status === "active");
          break;
        case "exhausted":
          registrations = registrations.filter((r) => r.status === "exhausted");
          break;
        case "pending":
          registrations = registrations.filter((r) => r.status === "pending");
          break;
        case "today":
          const today = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
          registrations = registrations.filter((r) => r.createdAt.startsWith(today));
          break;
      }
      if (format === "json") {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Disposition", `attachment; filename="registrations-${Date.now()}.json"`);
        res.json(registrations);
      } else if (format === "csv") {
        const csvData = stringify(
          registrations.map((r) => ({
            ID: r.id,
            Name: r.name,
            Email: r.email,
            Phone: r.phone,
            Organization: r.organization,
            "Group Size": r.groupSize,
            "Scans Used": r.scans,
            "Max Scans": r.maxScans,
            "Has QR": r.hasQR ? "Yes" : "No",
            Status: r.status,
            "Created At": r.createdAt
          })),
          { header: true }
        );
        res.setHeader("Content-Type", "text/csv");
        res.setHeader("Content-Disposition", `attachment; filename="registrations-${Date.now()}.csv"`);
        res.send(csvData);
      } else if (format === "pdf") {
        const pdf = await storage.exportToPDF(registrations);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="registrations-${Date.now()}.pdf"`);
        res.send(pdf);
      } else if (format === "xlsx") {
        const excel = storage.exportToExcel(registrations);
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="registrations-${Date.now()}.xlsx"`);
        res.send(excel);
      } else {
        res.status(400).json({ error: "Invalid export format" });
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Export failed" });
    }
  });
  app2.post("/api/admin/forms", requireAdmin, express.json(), async (req, res) => {
    try {
      const validated = eventFormSchema.parse(req.body);
      const form = await storage.createEventForm(validated);
      res.json({ success: true, form });
    } catch (error) {
      res.status(400).json({ error: error.message || "Invalid form data" });
    }
  });
  app2.get("/api/admin/forms", requireAdmin, async (req, res) => {
    try {
      const forms = await storage.getAllEventForms();
      res.json(forms);
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to fetch forms" });
    }
  });
  app2.get("/api/admin/forms/:id", requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const form = await storage.getEventForm(id);
      if (!form) {
        return res.status(404).json({ error: "Form not found" });
      }
      res.json(form);
    } catch (error) {
      res.status(500).json({ error: error.message || "Failed to fetch form" });
    }
  });
  app2.put("/api/admin/forms/:id", requireAdmin, express.json(), async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const validated = eventFormSchema.parse(req.body);
      const success = await storage.updateEventForm(id, validated);
      if (success) {
        const updated = await storage.getEventForm(id);
        res.json({ success: true, form: updated });
      } else {
        res.status(500).json({ error: "Failed to update form" });
      }
    } catch (error) {
      res.status(400).json({ error: error.message || "Invalid form data" });
    }
  });
  app2.post("/api/admin/forms/:id/publish", requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const success = await storage.publishEventForm(id);
      if (success) {
        const form = await storage.getEventForm(id);
        res.json({ success: true, form });
      } else {
        res.status(500).json({ error: "Failed to publish form" });
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Publish failed" });
    }
  });
  app2.post("/api/admin/forms/:id/unpublish", requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const success = await storage.unpublishEventForm(id);
      if (success) {
        const form = await storage.getEventForm(id);
        res.json({ success: true, form });
      } else {
        res.status(500).json({ error: "Failed to unpublish form" });
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Unpublish failed" });
    }
  });
  app2.delete("/api/admin/forms/:id", requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const success = await storage.deleteEventForm(id);
      if (success) {
        res.json({ success: true });
      } else {
        res.status(500).json({ error: "Failed to delete form" });
      }
    } catch (error) {
      res.status(500).json({ error: error.message || "Delete failed" });
    }
  });
  app2.post("/api/admin/upload-image", requireAdmin, upload.single("image"), async (req, res) => {
    try {
      if (!req.file) {
        console.error("No file in request");
        return res.status(400).json({ error: "No image file provided" });
      }
      const imageUrl = `/attached_assets/uploads/${req.file.filename}`;
      console.log("Image uploaded successfully:", imageUrl);
      res.json({ success: true, imageUrl });
    } catch (error) {
      console.error("Image upload error:", error);
      res.status(500).json({ error: error.message || "Image upload failed" });
    }
  });
  app2.post("/api/upload-photo", upload.single("photo"), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No photo file provided" });
      }
      const photoUrl = `/attached_assets/uploads/${req.file.filename}`;
      res.json({ success: true, photoUrl });
    } catch (error) {
      console.error("Photo upload error:", error);
      res.status(500).json({ error: error.message || "Photo upload failed" });
    }
  });
  const httpServer = createServer(app2);
  return httpServer;
}

// server/vite.ts
import express2 from "express";
import fs2 from "fs";
import path3 from "path";
import { createServer as createViteServer, createLogger } from "vite";

// vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path2 from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";
var vite_config_default = defineConfig({
  base: "/event/",
  plugins: [
    react(),
    runtimeErrorOverlay(),
    ...process.env.NODE_ENV !== "production" && process.env.REPL_ID !== void 0 ? [
      await import("@replit/vite-plugin-cartographer").then(
        (m) => m.cartographer()
      ),
      await import("@replit/vite-plugin-dev-banner").then(
        (m) => m.devBanner()
      )
    ] : []
  ],
  resolve: {
    alias: {
      "@": path2.resolve(import.meta.dirname, "client", "src"),
      "@shared": path2.resolve(import.meta.dirname, "shared"),
      "@assets": path2.resolve(import.meta.dirname, "attached_assets")
    }
  },
  root: path2.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path2.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"]
    }
  }
});

// server/vite.ts
import { nanoid as nanoid2 } from "nanoid";
var viteLogger = createLogger();
function log(message, source = "express") {
  const formattedTime = (/* @__PURE__ */ new Date()).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}
async function setupVite(app2, server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true
  };
  const vite = await createViteServer({
    ...vite_config_default,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        process.exit(1);
      }
    },
    server: serverOptions,
    appType: "custom"
  });
  app2.use(vite.middlewares);
  app2.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    try {
      const clientTemplate = path3.resolve(
        import.meta.dirname,
        "..",
        "client",
        "index.html"
      );
      let template = await fs2.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid2()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e);
      next(e);
    }
  });
}
function serveStatic(app2) {
  const distPath = path3.resolve(import.meta.dirname, "public");
  if (!fs2.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app2.use(express2.static(distPath));
  app2.use("*", (_req, res) => {
    res.sendFile(path3.resolve(distPath, "index.html"));
  });
}

// server/index.ts
var app = express3();
app.use(express3.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express3.urlencoded({ extended: false }));
app.use((req, res, next) => {
  const start = Date.now();
  const path4 = req.path;
  let capturedJsonResponse = void 0;
  const originalResJson = res.json;
  res.json = function(bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path4.startsWith("/api")) {
      let logLine = `${req.method} ${path4} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "\u2026";
      }
      log(logLine);
    }
  });
  next();
});
(async () => {
  await cleanupInvalidForms();
  const server = await registerRoutes(app);
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";
    res.status(status).json({ message });
    throw err;
  });
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true
  }, () => {
    log(`serving on port ${port}`);
  });
})();
