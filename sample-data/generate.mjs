/**
 * WeightGuard — Deterministic synthetic dataset generator.
 *
 * IMPORTANT: Every generated dataset is STRICTLY:
 *   SYNTHETIC DATA — DEMONSTRATION ONLY
 * Do not present any generated record or rupee amount as real customer data.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeCsv } from '../app/src/csv.mjs';

const OUT_DIR = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(OUT_DIR, { recursive: true });

// Deterministic Mulberry32 PRNG
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SKU_HEADERS = [
  'SKU',
  'Dead Weight (g)',
  'Packaging Weight (g)',
  'Length (cm)',
  'Breadth (cm)',
  'Height (cm)',
  'Packaging Type',
];

const SKU_ROWS = [
  { SKU: 'KURTA-COT-M', 'Dead Weight (g)': 280, 'Packaging Weight (g)': 35, 'Length (cm)': 28, 'Breadth (cm)': 22, 'Height (cm)': 3, 'Packaging Type': 'flyer' },
  { SKU: 'SERUM-30ML', 'Dead Weight (g)': 190, 'Packaging Weight (g)': 90, 'Length (cm)': 14, 'Breadth (cm)': 10, 'Height (cm)': 8, 'Packaging Type': 'box' },
  { SKU: 'LAMP-CERAMIC', 'Dead Weight (g)': 400, 'Packaging Weight (g)': 0, 'Length (cm)': 30, 'Breadth (cm)': 20, 'Height (cm)': 10, 'Packaging Type': 'box' },
  { SKU: 'SNEAKER-UK9', 'Dead Weight (g)': 720, 'Packaging Weight (g)': 220, 'Length (cm)': 34, 'Breadth (cm)': 22, 'Height (cm)': 13, 'Packaging Type': 'box' },
  { SKU: 'TSHIRT-BLK-L', 'Dead Weight (g)': 220, 'Packaging Weight (g)': 30, 'Length (cm)': 26, 'Breadth (cm)': 20, 'Height (cm)': 2, 'Packaging Type': 'polybag' },
  { SKU: 'CABLE-USBC-2M', 'Dead Weight (g)': 95, 'Packaging Weight (g)': 25, 'Length (cm)': 18, 'Breadth (cm)': 12, 'Height (cm)': 3, 'Packaging Type': 'flyer' },
  { SKU: 'JAR-CANDLE-XL', 'Dead Weight (g)': 880, 'Packaging Weight (g)': 119, 'Length (cm)': 16, 'Breadth (cm)': 16, 'Height (cm)': 15, 'Packaging Type': 'box' },
  { SKU: 'POT-EXACT-1KG', 'Dead Weight (g)': 900, 'Packaging Weight (g)': 100, 'Length (cm)': 16, 'Breadth (cm)': 16, 'Height (cm)': 15, 'Packaging Type': 'flyer' },
  { SKU: 'TOTE-1001G', 'Dead Weight (g)': 961, 'Packaging Weight (g)': 40, 'Length (cm)': 20, 'Breadth (cm)': 18, 'Height (cm)': 8, 'Packaging Type': 'flyer' },
  { SKU: 'CUSHION-FLUFF', 'Dead Weight (g)': 450, 'Packaging Weight (g)': 60, 'Length (cm)': 40, 'Breadth (cm)': 40, 'Height (cm)': 15, 'Packaging Type': 'box' },
];

const RATE_HEADERS = [
  'Courier',
  'Service',
  'Zone',
  'Base Weight (g)',
  'Base Charge (INR)',
  'Addl Slab (g)',
  'Addl Charge (INR)',
  'Divisor',
  'Min Weight (g)',
  'Fuel Surcharge Pct',
  'RTO Multiplier',
  'COD Fee (INR)',
];

const RATE_ROWS = [
  { Courier: 'Delhivery', Service: 'Surface', Zone: 'Z1', 'Base Weight (g)': 500, 'Base Charge (INR)': 45, 'Addl Slab (g)': 500, 'Addl Charge (INR)': 32, Divisor: 5000, 'Min Weight (g)': 500, 'Fuel Surcharge Pct': 0, 'RTO Multiplier': 1.0, 'COD Fee (INR)': 35 },
  { Courier: 'Delhivery', Service: 'Surface', Zone: 'Z2', 'Base Weight (g)': 500, 'Base Charge (INR)': 55, 'Addl Slab (g)': 500, 'Addl Charge (INR)': 40, Divisor: 5000, 'Min Weight (g)': 500, 'Fuel Surcharge Pct': 0, 'RTO Multiplier': 1.0, 'COD Fee (INR)': 35 },
  { Courier: 'XpressBees', Service: 'Surface', Zone: 'Z1', 'Base Weight (g)': 500, 'Base Charge (INR)': 42, 'Addl Slab (g)': 500, 'Addl Charge (INR)': 30, Divisor: 5000, 'Min Weight (g)': 500, 'Fuel Surcharge Pct': 0, 'RTO Multiplier': 1.0, 'COD Fee (INR)': 30 },
  { Courier: 'XpressBees', Service: 'Surface', Zone: 'Z2', 'Base Weight (g)': 500, 'Base Charge (INR)': 52, 'Addl Slab (g)': 500, 'Addl Charge (INR)': 38, Divisor: 5000, 'Min Weight (g)': 500, 'Fuel Surcharge Pct': 0, 'RTO Multiplier': 1.0, 'COD Fee (INR)': 30 },
  { Courier: 'DTDC', Service: 'Surface', Zone: 'Z1', 'Base Weight (g)': 500, 'Base Charge (INR)': 48, 'Addl Slab (g)': 500, 'Addl Charge (INR)': 35, Divisor: 5000, 'Min Weight (g)': 500, 'Fuel Surcharge Pct': 5, 'RTO Multiplier': 1.0, 'COD Fee (INR)': 40 },
  { Courier: 'Blue Dart', Service: 'Air', Zone: 'Z3', 'Base Weight (g)': 500, 'Base Charge (INR)': 85, 'Addl Slab (g)': 500, 'Addl Charge (INR)': 65, Divisor: 5000, 'Min Weight (g)': 500, 'Fuel Surcharge Pct': 10, 'RTO Multiplier': 1.0, 'COD Fee (INR)': 50 },
];

const SHIPMENT_HEADERS = [
  'AWB',
  'Order ID',
  'Shipment ID',
  'Provider',
  'Courier',
  'Service',
  'Zone',
  'SKU',
  'Quantity',
  'Package Count',
  'Packaging Type',
  'Status',
  'Discrepancy Date',
  'Delivered Date',
  'Panel Deadline',
  'Applied Weight (g)',
  'Dead Weight (g)',
  'Charged Weight (g)',
  'Length (cm)',
  'Breadth (cm)',
  'Height (cm)',
  'Applied Amount',
  'Charged Amount',
  'Additional Charge',
  'Claim ID',
  'Claim Status',
  'Is RTO',
  'Customer Name',
  'Phone',
  'Remarks',
];

function makeFixedCases() {
  // Reference "as-of" demonstration date: 2026-12-28
  return [
    // 0: MANDATORY calculation example — 400g + 30x20x10cm => vol 1.2kg => 1.5kg slab => NO DISCREPANCY
    {
      AWB: '000900000001',
      'Order ID': 'DEMO-MAND-001',
      'Shipment ID': 'SHP-0001',
      Provider: 'shiprocket',
      Courier: 'Delhivery',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'LAMP-CERAMIC',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-24',
      'Delivered Date': '2026-12-26',
      'Panel Deadline': '',
      'Applied Weight (g)': 400,
      'Dead Weight (g)': 400,
      'Charged Weight (g)': 1500,
      'Length (cm)': 30,
      'Breadth (cm)': 20,
      'Height (cm)': 10,
      'Applied Amount': 45,
      'Charged Amount': 109,
      'Additional Charge': 64,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': 'SYNTHETIC USER A',
      Phone: '9000000001',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Mandatory 400g / 30x20x10cm => 1.2kg => 1.5kg slab (valid)',
    },
    // 1: Flyer <= 1000g wrongly charged volumetric 1500g (Delhivery)
    {
      AWB: '000900000002',
      'Order ID': 'DEMO-FLYER-002',
      'Shipment ID': 'SHP-0002',
      Provider: 'delhivery',
      Courier: 'Delhivery',
      Service: 'Surface',
      Zone: 'Z2',
      SKU: 'KURTA-COT-M',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'flyer',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-20',
      'Delivered Date': '2026-12-22',
      'Panel Deadline': '',
      'Applied Weight (g)': 315,
      'Dead Weight (g)': 315,
      'Charged Weight (g)': 1500,
      'Length (cm)': 28,
      'Breadth (cm)': 22,
      'Height (cm)': 10,
      'Applied Amount': 55,
      'Charged Amount': 135,
      'Additional Charge': 80,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': 'SYNTHETIC USER B',
      Phone: '9000000002',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Flyer parcel <= 1kg billed volumetric',
    },
    // 2: Exact 999g boundary -> 1000g slab (valid)
    {
      AWB: '000900000999',
      'Order ID': 'DEMO-BND-999',
      'Shipment ID': 'SHP-0999',
      Provider: 'shiprocket',
      Courier: 'XpressBees',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'JAR-CANDLE-XL',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-26',
      'Delivered Date': '2026-12-27',
      'Panel Deadline': '2026-12-29',
      'Applied Weight (g)': 999,
      'Dead Weight (g)': 999,
      'Charged Weight (g)': 1000,
      'Length (cm)': 16,
      'Breadth (cm)': 16,
      'Height (cm)': 15,
      'Applied Amount': 72,
      'Charged Amount': 72,
      'Additional Charge': 0,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Exact 999g => 1000g slab',
    },
    // 3: Exact 1000g boundary -> 1000g slab (flyer eligible!)
    {
      AWB: '000900001000',
      'Order ID': 'DEMO-BND-1000',
      'Shipment ID': 'SHP-1000',
      Provider: 'delhivery',
      Courier: 'Delhivery',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'POT-EXACT-1KG',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'flyer',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-18',
      'Delivered Date': '2026-12-20',
      'Panel Deadline': '',
      'Applied Weight (g)': 1000,
      'Dead Weight (g)': 1000,
      'Charged Weight (g)': 1500,
      'Length (cm)': 25,
      'Breadth (cm)': 20,
      'Height (cm)': 14,
      'Applied Amount': 77,
      'Charged Amount': 109,
      'Additional Charge': 32,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Exact 1000g flyer charged 1500g',
    },
    // 4: Exact 1001g boundary -> 1500g slab (exceeds flyer 1kg cap!)
    {
      AWB: '000900001001',
      'Order ID': 'DEMO-BND-1001',
      'Shipment ID': 'SHP-1001',
      Provider: 'delhivery',
      Courier: 'Delhivery',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'TOTE-1001G',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'flyer',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-18',
      'Delivered Date': '2026-12-20',
      'Panel Deadline': '',
      'Applied Weight (g)': 1001,
      'Dead Weight (g)': 1001,
      'Charged Weight (g)': 1500,
      'Length (cm)': 20,
      'Breadth (cm)': 18,
      'Height (cm)': 8,
      'Applied Amount': 109,
      'Charged Amount': 109,
      'Additional Charge': 0,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Exact 1001g => 1500g valid slab (exceeds 1kg flyer cap)',
    },
    // 5: Incorrect slab rounding (charged 2500g instead of 1500g for 1200g vol)
    {
      AWB: '000900000006',
      'Order ID': 'DEMO-SLAB-006',
      'Shipment ID': 'SHP-0006',
      Provider: 'shiprocket',
      Courier: 'XpressBees',
      Service: 'Surface',
      Zone: 'Z2',
      SKU: 'SERUM-30ML',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-22',
      'Delivered Date': '2026-12-24',
      'Panel Deadline': '',
      'Applied Weight (g)': 280,
      'Dead Weight (g)': 280,
      'Charged Weight (g)': 2500,
      'Length (cm)': 14,
      'Breadth (cm)': 10,
      'Height (cm)': 8,
      'Applied Amount': 52,
      'Charged Amount': 204,
      'Additional Charge': 152,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Overcharged 2500g vs expected 500g slab',
    },
    // 6: Missing dimensions
    {
      AWB: '000900000007',
      'Order ID': 'DEMO-NODIM-007',
      'Shipment ID': 'SHP-0007',
      Provider: 'shiprocket',
      Courier: 'DTDC',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'UNKNOWN-SKU',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': '',
      Status: 'In Transit',
      'Discrepancy Date': '2026-12-25',
      'Delivered Date': '',
      'Panel Deadline': '',
      'Applied Weight (g)': 350,
      'Dead Weight (g)': 350,
      'Charged Weight (g)': 1500,
      'Length (cm)': '',
      'Breadth (cm)': '',
      'Height (cm)': '',
      'Applied Amount': 50.4,
      'Charged Amount': 123.9,
      'Additional Charge': 73.5,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Missing dimensions & packaging type',
    },
    // 7: Duplicate AWB of row 5 (must NOT double count!)
    {
      AWB: '000900000006',
      'Order ID': 'DEMO-SLAB-006',
      'Shipment ID': 'SHP-0006',
      Provider: 'shiprocket',
      Courier: 'XpressBees',
      Service: 'Surface',
      Zone: 'Z2',
      SKU: 'SERUM-30ML',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-22',
      'Delivered Date': '2026-12-24',
      'Panel Deadline': '',
      'Applied Weight (g)': 280,
      'Dead Weight (g)': 280,
      'Charged Weight (g)': 2500,
      'Length (cm)': 14,
      'Breadth (cm)': 10,
      'Height (cm)': 8,
      'Applied Amount': 52,
      'Charged Amount': 204,
      'Additional Charge': 152,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Duplicate export row',
    },
    // 8: Existing active claim
    {
      AWB: '000900000009',
      'Order ID': 'DEMO-CLM-009',
      'Shipment ID': 'SHP-0009',
      Provider: 'delhivery',
      Courier: 'Delhivery',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'SNEAKER-UK9',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-10',
      'Delivered Date': '2026-12-12',
      'Panel Deadline': '',
      'Applied Weight (g)': 940,
      'Dead Weight (g)': 940,
      'Charged Weight (g)': 3000,
      'Length (cm)': 34,
      'Breadth (cm)': 22,
      'Height (cm)': 13,
      'Applied Amount': 109,
      'Charged Amount': 205,
      'Additional Charge': 96,
      'Claim ID': 'DLV-CLM-7712',
      'Claim Status': 'Under review',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Already submitted active claim',
    },
    // 9: Expired claim
    {
      AWB: '000900000010',
      'Order ID': 'DEMO-EXP-010',
      'Shipment ID': 'SHP-0010',
      Provider: 'shiprocket',
      Courier: 'XpressBees',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'SERUM-30ML',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-01',
      'Delivered Date': '2026-12-03',
      'Panel Deadline': '',
      'Applied Weight (g)': 280,
      'Dead Weight (g)': 280,
      'Charged Weight (g)': 1500,
      'Length (cm)': 14,
      'Breadth (cm)': 10,
      'Height (cm)': 8,
      'Applied Amount': 42,
      'Charged Amount': 102,
      'Additional Charge': 60,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Expired Shiprocket window',
    },
    // 10: Invalid date + holiday/weekend check
    {
      AWB: '000900000011',
      'Order ID': 'DEMO-BADDT-011',
      'Shipment ID': 'SHP-0011',
      Provider: 'shiprocket',
      Courier: 'Delhivery',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'CABLE-USBC-2M',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'flyer',
      Status: 'Delivered',
      'Discrepancy Date': '2026-02-30',
      'Delivered Date': '32/13/2026',
      'Panel Deadline': '',
      'Applied Weight (g)': 120,
      'Dead Weight (g)': 120,
      'Charged Weight (g)': 1000,
      'Length (cm)': 18,
      'Breadth (cm)': 12,
      'Height (cm)': 3,
      'Applied Amount': '',
      'Charged Amount': '',
      'Additional Charge': '',
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Invalid date & missing rate amounts',
    },
    // 11: Negative value guard
    {
      AWB: '000900000012',
      'Order ID': 'DEMO-NEG-012',
      'Shipment ID': 'SHP-0012',
      Provider: 'generic',
      Courier: 'Blue Dart',
      Service: 'Air',
      Zone: 'Z3',
      SKU: 'SERUM-30ML',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-23',
      'Delivered Date': '2026-12-25',
      'Panel Deadline': '',
      'Applied Weight (g)': -200,
      'Dead Weight (g)': -200,
      'Charged Weight (g)': 1000,
      'Length (cm)': 14,
      'Breadth (cm)': 10,
      'Height (cm)': 8,
      'Applied Amount': 85,
      'Charged Amount': -50,
      'Additional Charge': '',
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Negative weight & charge rejected',
    },
    // 12: 1000x unit confusion (grams vs kg)
    {
      AWB: '000900000013',
      'Order ID': 'DEMO-UNIT-013',
      'Shipment ID': 'SHP-0013',
      Provider: 'shiprocket',
      Courier: 'XpressBees',
      Service: 'Surface',
      Zone: 'Z1',
      SKU: 'TSHIRT-BLK-L',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'polybag',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-24',
      'Delivered Date': '2026-12-25',
      'Panel Deadline': '',
      'Applied Weight (g)': 500000,
      'Dead Weight (g)': 500000,
      'Charged Weight (g)': 500,
      'Length (cm)': 26,
      'Breadth (cm)': 20,
      'Height (cm)': 2,
      'Applied Amount': 42,
      'Charged Amount': 42,
      'Additional Charge': 0,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: 1000x unit mismatch check',
    },
    // 13: Multi-package shipment
    {
      AWB: '000900000014',
      'Order ID': 'DEMO-MPS-014',
      'Shipment ID': 'SHP-0014',
      Provider: 'delhivery',
      Courier: 'Delhivery',
      Service: 'Surface',
      Zone: 'Z2',
      SKU: 'SNEAKER-UK9',
      Quantity: 2,
      'Package Count': 2,
      'Packaging Type': 'box',
      Status: 'Delivered',
      'Discrepancy Date': '2026-12-21',
      'Delivered Date': '2026-12-24',
      'Panel Deadline': '',
      'Applied Weight (g)': 1880,
      'Dead Weight (g)': 1880,
      'Charged Weight (g)': 4500,
      'Length (cm)': '',
      'Breadth (cm)': '',
      'Height (cm)': '',
      'Applied Amount': 175,
      'Charged Amount': 375,
      'Additional Charge': 200,
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY: Multi-package shipment manual review',
    },
    // 14: CSV formula-injection guard test + RTO shipment + missing rate card zone
    {
      AWB: '000900000015',
      'Order ID': 'DEMO-RTO-015',
      'Shipment ID': 'SHP-0015',
      Provider: 'shiprocket',
      Courier: 'DTDC',
      Service: 'Express',
      Zone: 'Z9',
      SKU: 'CUSHION-FLUFF',
      Quantity: 1,
      'Package Count': 1,
      'Packaging Type': 'box',
      Status: 'RTO Delivered',
      'Discrepancy Date': '2026-12-26',
      'Delivered Date': '2026-12-27',
      'Panel Deadline': '',
      'Applied Weight (g)': 510,
      'Dead Weight (g)': 510,
      'Charged Weight (g)': 5000,
      'Length (cm)': 40,
      'Breadth (cm)': 40,
      'Height (cm)': 15,
      'Applied Amount': '',
      'Charged Amount': '',
      'Additional Charge': '',
      'Claim ID': '',
      'Claim Status': '',
      'Is RTO': 'true',
      'Customer Name': '',
      Phone: '',
      Remarks: "=CMD|' /C calc'!A0 SYNTHETIC DATA — DEMONSTRATION ONLY: Formula-escape + RTO + missing rate card",
    },
  ];
}

function generateDataset(count, seed) {
  const rng = makeRng(seed);
  const rows = [...makeFixedCases()];
  const couriers = [
    { provider: 'shiprocket', courier: 'Delhivery', service: 'Surface', zone: 'Z1', base: 45, addl: 32 },
    { provider: 'shiprocket', courier: 'XpressBees', service: 'Surface', zone: 'Z1', base: 42, addl: 30 },
    { provider: 'delhivery', courier: 'Delhivery', service: 'Surface', zone: 'Z2', base: 55, addl: 40 },
    { provider: 'shiprocket', courier: 'DTDC', service: 'Surface', zone: 'Z1', base: 48, addl: 35 },
    { provider: 'shiprocket', courier: 'Blue Dart', service: 'Air', zone: 'Z3', base: 85, addl: 65 },
  ];

  for (let i = rows.length; i < count; i++) {
    const sku = SKU_ROWS[Math.floor(rng() * SKU_ROWS.length)];
    const c = couriers[Math.floor(rng() * couriers.length)];
    const qty = rng() < 0.1 ? 2 : 1;
    const dead = sku['Dead Weight (g)'] * qty + sku['Packaging Weight (g)'];
    const l = sku['Length (cm)'];
    const b = sku['Breadth (cm)'];
    const h = sku['Height (cm)'];
    const vol = Math.round(((l * b * h) / 5000) * 1000);
    const flyerOk = (sku['Packaging Type'] === 'flyer' || sku['Packaging Type'] === 'polybag') && dead <= 1000;
    const expected = flyerOk ? dead : Math.max(dead, vol);
    const expectedSlab = Math.ceil((Math.max(expected, 500) - 1e-9) / 500) * 500;

    const scenario = rng();
    let charged = expectedSlab;
    let addl = 0;
    let missingDims = false;
    let claimStatus = '';
    let claimId = '';
    const isRto = rng() < 0.08;
    const day = 1 + Math.floor(rng() * 27);
    const discDate = `2026-12-${String(day).padStart(2, '0')}`;
    const delivDay = Math.min(28, day + 2);
    const delivDate = rng() < 0.85 ? `2026-12-${String(delivDay).padStart(2, '0')}` : '';

    if (scenario < 0.22) {
      // Excess charge / over-billed slab
      const extraSlabs = 1 + Math.floor(rng() * 3);
      charged = expectedSlab + extraSlabs * 500;
      addl = extraSlabs * c.addl;
    } else if (scenario < 0.3) {
      // Missing dimensions case
      missingDims = true;
      charged = expectedSlab + 500;
      addl = c.addl;
    } else if (scenario < 0.34 && c.provider === 'delhivery') {
      claimId = `SYN-CLM-${i}`;
      claimStatus = rng() < 0.5 ? 'Submitted' : 'Under review';
      charged = expectedSlab + 500;
      addl = c.addl;
    }

    const expectedAmt = c.base + Math.max(0, (expectedSlab - 500) / 500) * c.addl;
    const chargedAmt = c.base + Math.max(0, (charged - 500) / 500) * c.addl;
    const awb = `00${String(1000000000 + i)}`;

    rows.push({
      AWB: awb,
      'Order ID': `SYN-ORD-${String(i).padStart(5, '0')}`,
      'Shipment ID': `SYN-SHP-${String(i).padStart(5, '0')}`,
      Provider: c.provider,
      Courier: c.courier,
      Service: c.service,
      Zone: c.zone,
      SKU: sku.SKU,
      Quantity: qty,
      'Package Count': 1,
      'Packaging Type': sku['Packaging Type'],
      Status: isRto ? 'RTO Delivered' : delivDate ? 'Delivered' : 'In Transit',
      'Discrepancy Date': discDate,
      'Delivered Date': delivDate,
      'Panel Deadline': '',
      'Applied Weight (g)': dead,
      'Dead Weight (g)': dead,
      'Charged Weight (g)': charged,
      'Length (cm)': missingDims ? '' : qty === 1 ? l : l + 2,
      'Breadth (cm)': missingDims ? '' : qty === 1 ? b : b + 2,
      'Height (cm)': missingDims ? '' : qty === 1 ? h : h + 4,
      'Applied Amount': expectedAmt,
      'Charged Amount': chargedAmt,
      'Additional Charge': addl,
      'Claim ID': claimId,
      'Claim Status': claimStatus,
      'Is RTO': isRto ? 'true' : 'false',
      'Customer Name': '',
      Phone: '',
      Remarks: 'SYNTHETIC DATA — DEMONSTRATION ONLY',
    });
  }

  // Two wrong charges in the demo file carry a deadline printed by the courier panel, so the demo has urgent cases.
  if (count === 100) {
    const printedDeadlines = { '000900000006': '2026-12-28', '001000000096': '2026-12-29' };
    for (const row of rows) {
      if (printedDeadlines[row.AWB]) row['Panel Deadline'] = printedDeadlines[row.AWB];
    }
  }

  return rows.slice(0, count);
}

writeFileSync(path.join(OUT_DIR, 'sku_master.csv'), serializeCsv(SKU_HEADERS, SKU_ROWS, { neutralizeFormulas: true }), 'utf8');
writeFileSync(path.join(OUT_DIR, 'rate_card.csv'), serializeCsv(RATE_HEADERS, RATE_ROWS, { neutralizeFormulas: true }), 'utf8');

for (const n of [100, 1000, 5000, 10000]) {
  const data = generateDataset(n, 20261228 + n);
  writeFileSync(
    path.join(OUT_DIR, `shipments_${n}.csv`),
    serializeCsv(SHIPMENT_HEADERS, data, { neutralizeFormulas: false }),
    'utf8'
  );
  console.log(`Generated shipments_${n}.csv (${data.length} rows)`);
}

// Keep formula-injection literal un-neutralized inside shipments_100.csv so exporter neutralization is genuinely tested!
const expected = {
  watermark: 'SYNTHETIC DATA — DEMONSTRATION ONLY',
  generated_for_as_of_ist: '2026-12-28',
  cases: {
    '000900000001': {
      description: 'Mandatory 400g + 30x20x10cm divisor 5000 => 1.2kg => 1.5kg slab => NO DISCREPANCY',
      volumetricWeightG: 1200,
      expectedSlabG: 1500,
      chargedWeightG: 1500,
      classification: 'NO DISCREPANCY',
    },
    '000900000002': {
      description: 'Flyer <= 1000g charged volumetric 1500g',
      expectedSlabG: 500,
      chargedWeightG: 1500,
      isFlyerEligible: true,
      classification: 'HIGH CONFIDENCE',
    },
    '000900000999': { description: 'Exact 999g => 1000g slab', expectedSlabG: 1000, classification: 'NO DISCREPANCY' },
    '000900001000': { description: 'Exact 1000g flyer => 1000g slab vs charged 1500g', expectedSlabG: 1000, isFlyerEligible: true, classification: 'HIGH CONFIDENCE' },
    '000900001001': { description: 'Exact 1001g flyer => exceeds 1kg cap => 1500g slab', expectedSlabG: 1500, isFlyerEligible: false, classification: 'NO DISCREPANCY' },
    '000900000006': { description: 'Overcharged 2500g vs expected 500g slab (plus duplicate row excluded from totals)', expectedSlabG: 500, classification: 'HIGH CONFIDENCE' },
    '000900000007': { description: 'Missing dimensions & packaging', classification: 'MEDIUM CONFIDENCE' },
    '000900000009': { description: 'Existing active claim DLV-CLM-7712', hasActiveExistingClaim: true },
    '000900000010': { description: 'Expired Shiprocket deadline', deadlineBucket: 'EXPIRED' },
    '000900000011': { description: 'Invalid dates 2026-02-30 and 32/13/2026', deadlineBucket: 'UNCERTAIN' },
    '000900000012': { description: 'Negative applied/dead weight & charge rejected', classification: 'INSUFFICIENT DATA' },
    '000900000013': { description: '1000x unit confusion', classification: 'MANUAL REVIEW' },
    '000900000014': { description: 'Multi-package shipment', classification: 'MANUAL REVIEW' },
  },
};
writeFileSync(path.join(OUT_DIR, 'expected_cases.json'), JSON.stringify(expected, null, 2), 'utf8');

writeFileSync(
  path.join(OUT_DIR, 'README.md'),
  `# Synthetic Sample Datasets\n\n> **SYNTHETIC DATA — DEMONSTRATION ONLY**\n\nAll CSV and JSON files in this directory are deterministically generated synthetic test fixtures for demonstrating and QA-testing WeightGuard. They do **not** represent real Shiprocket/Delhivery exports, real Indian brands, real customer PII, or actual recovered rupee amounts.\n\nFiles:\n- \`shipments_100.csv\` (includes all mandatory boundary cases, duplicate AWB, formula-injection literal, invalid dates, negative values, unit confusion, multi-package, RTO, and synthetic PII columns)\n- \`shipments_1000.csv\`\n- \`shipments_5000.csv\`\n- \`shipments_10000.csv\`\n- \`sku_master.csv\`\n- \`rate_card.csv\`\n- \`expected_cases.json\`\n- \`generate.mjs\` (re-run with \`node sample-data/generate.mjs\`)\n`,
  'utf8'
);
