# WeightGuard — Frequently Asked Questions (FAQ)

**Q1. Does WeightGuard upload my sales or customer data anywhere?**  
No. All parsing, auditing, evidence matching, and CSV exports run locally inside your browser memory with zero remote servers or tracking scripts.

**Q2. Can WeightGuard guarantee that couriers will refund flagged charges?**  
No. Couriers make final adjudication decisions based on official rules, manifested weights, and physical proof. WeightGuard focuses on surfacing high-confidence discrepancies early, preventing false positives, and structuring clean dispute packs.

**Q3. Why does WeightGuard sometimes say "Amount unavailable"?**  
If your CSV omits charge columns and no matching rate card row is supplied, WeightGuard refuses to invent rupee estimates and displays `Amount unavailable`.

**Q4. Why doesn't WeightGuard auto-submit disputes to Shiprocket or Delhivery?**  
Automated scraping or credential storage violates portal stability/security expectations and puts seller accounts at risk. Preparing clean drafts and preserving official blank bulk templates keeps you in full control.

**Q5. How does the Pre-Shipment Slab-Trap Calculator help?**  
Before dispatching a parcel, enter product weight, packaging weight, and box dimensions. WeightGuard warns if you are barely over a 500 g billing slab (e.g., 520 g billed as 1,000 g) so you can adjust packaging before pickup.

**Q6. What is the "Flyer ≤ 1 kg" rule?**  
Delhivery One publicly documents dead-weight-only billing up to 1 kg for parcels packed strictly in flyers/polybags, subject to manifested-weight and claim-eligibility restrictions. Always confirm courier-specific rules in your seller panel.

**Q7. Are bundled demo numbers real customer results?**  
No. Every bundled sample dataset is deterministically generated and explicitly watermarked **`SYNTHETIC DATA — DEMONSTRATION ONLY`**.
