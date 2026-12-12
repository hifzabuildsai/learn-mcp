/** Same id as src/demo-org.ts (kept inline so embed.mjs can import this file). */
export const DEMO_ORG_ID = "11111111-1111-4111-8111-111111111111";

/** Second sample company: stricter discounts than the demo org. */
export const STRICT_ORG_ID = "22222222-2222-4222-8222-222222222222";

export type PolicyBundle = {
  orgId: string;
  label: string;
  documents: { title: string; body: string }[];
};

export const POLICY_BUNDLES: PolicyBundle[] = [
  {
    orgId: DEMO_ORG_ID,
    label: "shared-demo (15% discount cap)",
    documents: [
      {
        title: "discounts",
        body: `1. Regular customers may receive a discount of up to fifteen percent on an order.
2. New customers are not eligible for promotional discounts until their third paid order.
3. Stacking two discount codes on one purchase order is not allowed.`,
      },
      {
        title: "returns",
        body: `1. Unopened goods may be returned within fourteen days of delivery for a full refund.
2. Opened items can be returned only if they are unused and in original packaging, with a restocking fee.
3. Thermal receipt rolls and custom labels cannot be returned once the pack is opened.`,
      },
      {
        title: "credit",
        body: `1. Invoice payment terms are net thirty days from the statement date.
2. Accounts more than sixty days overdue lose credit until the balance is cleared.
3. A new account starts on cash on delivery until two invoices are paid on time.`,
      },
    ],
  },
  {
    orgId: STRICT_ORG_ID,
    label: "strict-demo (8% discount cap)",
    documents: [
      {
        title: "discounts",
        body: `1. Regular customers may receive a discount of up to eight percent on an order.
2. New customers never receive a promotional discount in their first ninety days.
3. Manager approval is required for any discount above five percent.`,
      },
      {
        title: "returns",
        body: `1. Unopened goods may be returned within seven days of delivery for store credit, not a cash refund.
2. Opened items cannot be returned under any circumstances.
3. Furniture and display stands are final sale.`,
      },
      {
        title: "credit",
        body: `1. Invoice payment terms are net fifteen days from the statement date.
2. Accounts more than thirty days overdue are placed on cash on delivery.
3. Credit limit for a new account is fifty thousand PKR until reviewed.`,
      },
    ],
  },
];
