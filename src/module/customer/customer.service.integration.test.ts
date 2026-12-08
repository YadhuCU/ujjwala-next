import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ProductType } from "@/generated/client";
import { makeProduct, makeUser } from "@/test/factories";
import * as CustomerService from "./customer.service";
import * as LocationService from "@/module/location/location.service";

let userId: number;

beforeEach(async () => {
  userId = (await makeUser()).id;
});

function customerInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Hotel Blue",
    phone: "9876543210",
    address: "Beach Road",
    locationId: undefined,
    discount: 5,
    concernedPerson: "Manager",
    concernedPersonMobile: "9876500000",
    gstNumber: undefined,
    initialPendingAmount: 0,
    initialCylinderBalances: [],
    ...overrides,
  };
}

describe("updateCustomer", () => {
  it("updates the header fields", async () => {
    const created = await CustomerService.createCustomer(
      customerInput(),
      userId,
    );

    const updated = await CustomerService.updateCustomer(created.id, {
      name: "Hotel Green",
      phone: "9000000000",
      address: undefined,
      locationId: undefined,
      discount: 150.5,
      concernedPerson: undefined,
      concernedPersonMobile: undefined,
      gstNumber: undefined,
    });

    expect(updated.name).toBe("Hotel Green");
    expect(updated.phone).toBe("9000000000");
    expect(Number(updated.discount)).toBe(150.5);
    // Fields left out of the payload are cleared, not silently kept
    expect(updated.address).toBeNull();
  });

  // Opening balances are migration data — the update payload does not carry
  // them, so a later edit must not disturb what was captured at registration.
  it("leaves the opening balances untouched", async () => {
    const product = await makeProduct(ProductType.COMMERCIAL);

    const created = await CustomerService.createCustomer(
      customerInput({
        initialPendingAmount: 750,
        initialCylinderBalances: [{ productId: product.id, qty: 4 }],
      }),
      userId,
    );

    await CustomerService.updateCustomer(created.id, {
      name: "Renamed",
      phone: undefined,
      address: undefined,
      locationId: undefined,
      discount: undefined,
      concernedPerson: undefined,
      concernedPersonMobile: undefined,
      gstNumber: undefined,
    });

    const after = await prisma.customer.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(Number(after.initialPendingAmount)).toBe(750);

    const opening = await prisma.customerInitialCylinderBalance.findUniqueOrThrow(
      { where: { customerId_productId: { customerId: created.id, productId: product.id } } },
    );
    expect(opening.qty).toBe(4);

    // And the live ledger still reflects what they hold
    const ledger = await prisma.customerCylinderLedger.findUniqueOrThrow({
      where: {
        productId_customerId: { customerId: created.id, productId: product.id },
      },
    });
    expect(ledger.pendingCylinder).toBe(4);
  });

  it("rejects an unknown customer", async () => {
    await expect(
      CustomerService.updateCustomer(9999, {
        name: "Ghost",
        phone: undefined,
        address: undefined,
        locationId: undefined,
        discount: undefined,
        concernedPerson: undefined,
        concernedPersonMobile: undefined,
        gstNumber: undefined,
      }),
    ).rejects.toThrow(/not found/);
  });
});

describe("getCustomers", () => {
  it("hides deleted customers", async () => {
    const kept = await CustomerService.createCustomer(
      customerInput({ name: "Kept" }),
      userId,
    );
    const gone = await CustomerService.createCustomer(
      customerInput({ name: "Gone" }),
      userId,
    );

    await CustomerService.deleteCustomer(gone.id);

    const list = await CustomerService.getCustomers({});
    expect(list.map((c) => c.id)).toEqual([kept.id]);
  });

  it("frees a deleted customer's name, so they can be registered again", async () => {
    const first = await CustomerService.createCustomer(
      customerInput({ name: "Hotel Blue" }),
      userId,
    );
    await CustomerService.deleteCustomer(first.id);

    const again = await CustomerService.createCustomer(
      customerInput({ name: "Hotel Blue" }),
      userId,
    );
    expect(again.id).not.toBe(first.id);

    // The old row keeps its history, renamed so the two can be told apart
    const old = await prisma.customer.findUniqueOrThrow({ where: { id: first.id } });
    expect(old.isDeleted).toBe(true);
    expect(old.name).toBe(`Hotel Blue (deleted #${first.id})`);

    // and a second delete of the same name does not collide with the first
    await CustomerService.deleteCustomer(again.id);
    const third = await CustomerService.createCustomer(
      customerInput({ name: "Hotel Blue" }),
      userId,
    );
    expect((await CustomerService.getCustomers({})).map((c) => c.id)).toEqual([third.id]);
  });

  it("searches by name and phone", async () => {
    await CustomerService.createCustomer(
      customerInput({ name: "Seaside Hotel", phone: "9111111111" }),
      userId,
    );
    await CustomerService.createCustomer(
      customerInput({ name: "Hilltop Cafe", phone: "9222222222" }),
      userId,
    );

    const byName = await CustomerService.getCustomers({ search: "seaside" });
    expect(byName.map((c) => c.name)).toEqual(["Seaside Hotel"]);

    const byPhone = await CustomerService.getCustomers({ search: "9222" });
    expect(byPhone.map((c) => c.name)).toEqual(["Hilltop Cafe"]);
  });

  it("filters by location", async () => {
    const location = await LocationService.createLocation({
      name: "Kozhikode",
      district: undefined,
      locality: undefined,
      pincode: undefined,
    });

    await CustomerService.createCustomer(
      customerInput({ name: "Local", locationId: location.id }),
      userId,
    );
    await CustomerService.createCustomer(
      customerInput({ name: "Elsewhere" }),
      userId,
    );

    const list = await CustomerService.getCustomers({
      locationId: location.id,
    });
    expect(list.map((c) => c.name)).toEqual(["Local"]);
  });
});

describe("getCustomers — what each customer owes and holds", () => {
  // Staff used to open every ledger to find these out
  it("returns the pending amount and the cylinders still out, per size", async () => {
    const held = await makeProduct(ProductType.COMMERCIAL);
    const returned = await makeProduct(ProductType.COMMERCIAL);

    const created = await CustomerService.createCustomer(
      customerInput({
        initialPendingAmount: 1250.5,
        initialCylinderBalances: [
          { productId: held.id, qty: 4 },
          { productId: returned.id, qty: 0 },
        ],
      }),
      userId,
    );

    const [row] = await CustomerService.getCustomers({});

    expect(row.id).toBe(created.id);
    expect(Number(row.customerBalance?.pendingAmount)).toBe(1250.5);
    // A size with nothing out is not listed
    expect(
      row.customerCylinderLedgers.map((l) => [l.productId, l.pendingCylinder]),
    ).toEqual([[held.id, 4]]);
  });
});

describe("getCustomerById", () => {
  it("returns the opening cylinder balances with the record", async () => {
    const product = await makeProduct(ProductType.COMMERCIAL);

    const created = await CustomerService.createCustomer(
      customerInput({
        initialCylinderBalances: [{ productId: product.id, qty: 2 }],
      }),
      userId,
    );

    const found = await CustomerService.getCustomerById(created.id);
    expect(found.initialCylinderBalances).toHaveLength(1);
    expect(found.initialCylinderBalances[0].qty).toBe(2);
  });

  it("refuses a deleted customer", async () => {
    const created = await CustomerService.createCustomer(
      customerInput(),
      userId,
    );
    await CustomerService.deleteCustomer(created.id);

    await expect(
      CustomerService.getCustomerById(created.id),
    ).rejects.toThrow(/not found/);
  });
});

// A domestic sale is a field staff member's round with no customer, so nothing
// would ever collect a domestic holding back.
describe("opening cylinder holdings", () => {
  const holding = (productId: number) =>
    customerInput({ initialCylinderBalances: [{ productId, qty: 4 }] });

  it("accepts commercial cylinders", async () => {
    const product = await makeProduct(ProductType.COMMERCIAL);

    const customer = await CustomerService.createCustomer(
      holding(product.id),
      userId,
    );

    expect(
      await prisma.customerCylinderLedger.findFirstOrThrow({
        where: { customerId: customer.id, productId: product.id },
      }),
    ).toMatchObject({ pendingCylinder: 4 });
  });

  it.each([ProductType.DOMESTIC, ProductType.ARB, ProductType.OTHER])(
    "refuses %s products",
    async (type) => {
      const product = await makeProduct(type);

      await expect(
        CustomerService.createCustomer(holding(product.id), userId),
      ).rejects.toThrow(/only commercial cylinders/i);
      expect(await prisma.customer.count()).toBe(0);
    },
  );
});

describe("customer activity log", () => {
  it("records the opening balance on create and the changed fields on edit", async () => {
    const created = await CustomerService.createCustomer(
      customerInput({ initialPendingAmount: 750 }),
      userId,
    );
    await CustomerService.updateCustomer(
      created.id,
      {
        ...customerInput(),
        discount: 10,
      },
      userId,
    );

    const logs = await prisma.activityLog.findMany({
      where: { module: "CUSTOMER" },
      orderBy: { id: "asc" },
    });
    expect(logs.map((l) => l.action)).toEqual(["CREATE", "UPDATE"]);
    expect(logs[0].summary).toContain("Opening balance ₹750.00");
    expect(logs[1]).toMatchObject({ reference: "Hotel Blue", actorId: userId });
    expect(logs[1].summary).toBe("Unit discount ₹5.00 → ₹10.00");
  });
});
