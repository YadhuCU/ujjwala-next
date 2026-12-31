import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CommercialSaleType, PaymentType, ProductType } from "@/generated/client";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import { invalidateRbac } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import {
  makeCustomer,
  makeProduct,
  makeStock,
  makeUserWithRoles,
  seedGodown,
  syncPermissionCatalogue,
} from "@/test/factories";
import * as CommercialSaleService from "@/module/commercial-sale/commercial-sale.service";

// The real handlers and the real permission check, read from the database.
// Only who is signed in is made up.
const signedIn = vi.hoisted(() => ({ id: 0 }));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: String(signedIn.id), name: "Someone" } }),
}));

const held = await import("@/app/api/security-deposits/held/route");
const refunds = await import("@/app/api/security-deposits/refunds/route");
const refundById = await import("@/app/api/security-deposits/refunds/[id]/route");

const URL = "http://test/api/security-deposits";

let customerId: number;
let productId: number;

async function signIn(permissions: Permission[], isSystem = false) {
  const rows = await prisma.permission.findMany({ where: { code: { in: permissions } } });
  const role = await prisma.role.create({
    data: {
      name: `Role ${permissions.length}${isSystem}`,
      isSystem,
      rolePermissions: { create: rows.map((p) => ({ permissionId: p.id })) },
    },
  });
  signedIn.id = (await makeUserWithRoles([role.id])).id;
  // Ids restart with every test; an answer cached for the last one must not serve
  invalidateRbac(signedIn.id);
}

const post = (body: object) =>
  refunds.POST(new Request(`${URL}/refunds`, { method: "POST", body: JSON.stringify(body) }));
const reverse = (id: number) =>
  refundById.DELETE(new NextRequest(`${URL}/refunds/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id: String(id) }),
  });
const body = () => ({
  source: "COMMERCIAL",
  customerId,
  productId,
  quantity: 1,
  unitAmount: 2000,
  settlement: "CASH",
});

beforeEach(async () => {
  await syncPermissionCatalogue();
  customerId = (await makeCustomer()).id;
  productId = (await makeProduct(ProductType.COMMERCIAL)).id;
  await seedGodown(productId, { filledQty: 10 });
  const stockId = (await makeStock(productId, 10)).id;
  const seller = await makeUserWithRoles([]);
  await CommercialSaleService.createCommercialSale(
    {
      customerId,
      invoiceDate: new Date(),
      paymentType: PaymentType.CASH,
      paidAmount: 0,
      fieldStaffId: undefined,
      notes: undefined,
      items: [
        {
          stockId,
          saleType: CommercialSaleType.SALE,
          quantity: 2,
          salePrice: 2900,
          unitDiscount: undefined,
          securityDeposit: 2000,
        },
      ],
      returns: [],
    },
    seller.id,
  );
});

describe("security deposit routes", () => {
  it("refuse a field staff member everywhere", async () => {
    // What the field staff starter role holds that comes nearest to this
    await signIn([
      PERMISSIONS.CUSTOMER_READ,
      PERMISSIONS.COMMERCIAL_SALE_CREATE,
      PERMISSIONS.COMMERCIAL_SALE_READ,
      PERMISSIONS.DOMESTIC_SALE_CREATE,
      PERMISSIONS.DOMESTIC_SALE_READ_OWN,
    ]);

    const responses = await Promise.all([
      held.GET(new NextRequest(`${URL}/held?source=COMMERCIAL&customerId=${customerId}`)),
      refunds.GET(new NextRequest(`${URL}/refunds`)),
      post(body()),
      reverse(1),
    ]);
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    expect(await prisma.securityDepositRefund.count()).toBe(0);
  });

  it("let someone who may only look, look", async () => {
    await signIn([PERMISSIONS.SECURITY_DEPOSIT_READ]);
    expect((await held.GET(new NextRequest(`${URL}/held?source=DOMESTIC`))).status).toBe(200);
    expect((await post(body())).status).toBe(403);
    expect((await reverse(1)).status).toBe(403);
  });

  it.each([
    ["the office", [PERMISSIONS.SECURITY_DEPOSIT_READ, PERMISSIONS.SECURITY_DEPOSIT_REFUND], false],
    ["an owner", [], true],
  ] as const)("let %s see, refund and reverse", async (_who, permissions, isSystem) => {
    await signIn([...permissions], isSystem);

    const before = await held.GET(
      new NextRequest(`${URL}/held?source=COMMERCIAL&customerId=${customerId}`),
    );
    expect((await before.json()).data).toMatchObject([{ quantity: 2, amount: 4000 }]);

    const made = await post(body());
    expect(made.status).toBe(201);
    const { data } = await made.json();
    // Plain numbers on the wire, and recorded as whoever is signed in
    expect(data).toMatchObject({ amount: 2000, unitAmount: 2000, createdBy: { id: signedIn.id } });

    const list = await refunds.GET(new NextRequest(`${URL}/refunds?customerId=${customerId}`));
    expect((await list.json()).data).toMatchObject([{ id: data.id }]);

    expect((await reverse(data.id)).status).toBe(200);
    expect((await reverse(data.id)).status).toBe(409);
  });

  it("answer a bad request plainly", async () => {
    await signIn([PERMISSIONS.SECURITY_DEPOSIT_READ, PERMISSIONS.SECURITY_DEPOSIT_REFUND]);
    expect((await held.GET(new NextRequest(`${URL}/held?source=COMMERCIAL`))).status).toBe(422);
    expect((await post({ ...body(), quantity: 0 })).status).toBe(422);
    expect((await post({ ...body(), quantity: 3, unitAmount: 1 })).status).toBe(409);
    expect((await reverse(999)).status).toBe(404);
  });
});
