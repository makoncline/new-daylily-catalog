import { http, HttpResponse } from "msw";

const capturedEmails = [];
const customerId = "cus_integration_checkout";
let customerEmail = "";
let checkoutSuccessUrl = "";
let checkoutCancelUrl = "";
let lastCheckoutSession = null;
let checkoutAttempts = 0;
let paid = false;

function queryValues(params, prefix) {
  return [...params.entries()]
    .filter(([name]) => name.startsWith(prefix))
    .sort(([left], [right]) =>
      left.localeCompare(right, undefined, { numeric: true }),
    )
    .map(([, value]) => value);
}

function captureSesEmail(params) {
  const email = {
    id: `integration-email-${capturedEmails.length + 1}`,
    from: params.get("Source") ?? "",
    to: queryValues(params, "Destination.ToAddresses.member."),
    bcc: queryValues(params, "Destination.BccAddresses.member."),
    replyTo: queryValues(params, "ReplyToAddresses.member."),
    subject: params.get("Message.Subject.Data") ?? "",
    text: params.get("Message.Body.Text.Data") ?? "",
  };
  capturedEmails.push(email);
  console.log(
    [
      "",
      `[integration email] ${email.subject}`,
      `From: ${email.from}`,
      `To: ${email.to.join(", ")}`,
      email.bcc.length > 0 ? `Bcc: ${email.bcc.join(", ")}` : "",
      email.replyTo.length > 0 ? `Reply-To: ${email.replyTo.join(", ")}` : "",
      "",
      email.text,
    ]
      .filter((line) => line !== "")
      .join("\n"),
  );
  return email;
}

export const integrationNetworkHandlers = [
  http.get("*/__health", () => HttpResponse.text("ok")),
  http.get("*/__emails", () => HttpResponse.json(capturedEmails)),
  http.delete("*/__emails", () => {
    capturedEmails.length = 0;
    return new HttpResponse(null, { status: 204 });
  }),
  http.post("*/ses", async ({ request }) => {
    const params = new URLSearchParams(await request.text());
    if (params.get("Action") !== "SendEmail") {
      return HttpResponse.json(
        { error: `Unsupported SES action: ${params.get("Action")}` },
        { status: 400 },
      );
    }

    const email = captureSesEmail(params);
    return HttpResponse.xml(`
      <SendEmailResponse xmlns="http://ses.amazonaws.com/doc/2010-12-01/">
        <SendEmailResult><MessageId>${email.id}</MessageId></SendEmailResult>
        <ResponseMetadata><RequestId>${email.id}</RequestId></ResponseMetadata>
      </SendEmailResponse>
    `);
  }),
  http.get("*/v1/prices", () => {
    return HttpResponse.json({
      object: "price",
      data: [
        {
          id: "price_integration_monthly",
          object: "price",
          active: true,
          currency: "usd",
          product: "prod_integration_membership",
          recurring: { interval: "month", interval_count: 1 },
          type: "recurring",
          unit_amount: 1299,
          unit_amount_decimal: "1299",
        },
      ],
      has_more: false,
    });
  }),
  http.get("*/__checkout", () =>
    HttpResponse.json(lastCheckoutSession, {
      headers: { "x-checkout-attempts": String(checkoutAttempts) },
    }),
  ),
  http.delete("*/__checkout", () => {
    customerEmail = checkoutSuccessUrl = checkoutCancelUrl = "";
    lastCheckoutSession = null;
    checkoutAttempts = 0;
    paid = false;
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("*/v1/customers", () =>
    HttpResponse.json({ object: "list", data: [], has_more: false }),
  ),
  http.post("*/v1/customers", async ({ request }) => {
    const body = await request.formData();
    customerEmail = String(body.get("email") ?? "");
    return HttpResponse.json({
      id: customerId,
      object: "customer",
      email: customerEmail,
    });
  }),
  http.post("*/v1/checkout/sessions", async ({ request }) => {
    checkoutAttempts++;
    const body = await request.formData();
    if (!customerEmail || body.get("customer") !== customerId) {
      return HttpResponse.json(
        { error: "Missing checkout customer" },
        { status: 400 },
      );
    }
    checkoutCancelUrl = String(body.get("cancel_url") ?? "");
    checkoutSuccessUrl = String(body.get("success_url") ?? "");
    lastCheckoutSession = {
      cancelUrl: checkoutCancelUrl,
      successUrl: checkoutSuccessUrl,
      metadata: {
        entry_source: String(body.get("metadata[entry_source]") ?? ""),
        import_id: String(body.get("metadata[import_id]") ?? ""),
        source: String(body.get("metadata[source]") ?? ""),
      },
      subscriptionDataMetadata: {
        entry_source: String(
          body.get("subscription_data[metadata][entry_source]") ?? "",
        ),
        import_id: String(
          body.get("subscription_data[metadata][import_id]") ?? "",
        ),
        source: String(body.get("subscription_data[metadata][source]") ?? ""),
      },
    };
    return HttpResponse.json({
      id: "cs_test_checkout",
      object: "checkout.session",
      url: new URL("/checkout", request.url).href,
    });
  }),
  http.get("*/checkout", () => {
    if (!checkoutSuccessUrl) return new HttpResponse(null, { status: 404 });
    return HttpResponse.html(
      `<p>${customerEmail.replaceAll("<", "&lt;")}</p><form method="post"><button>Pay</button></form><a href="${checkoutCancelUrl}">Cancel</a>`,
    );
  }),
  http.post("*/checkout", () => {
    paid = true;
    return new HttpResponse(null, {
      status: 303,
      headers: { Location: checkoutSuccessUrl },
    });
  }),
  http.get("*/v1/subscriptions", ({ request }) => {
    const customer = new URL(request.url).searchParams.get("customer");
    const active =
      (paid && customer === customerId) ||
      customer === "cus_integration_catalog_importer";
    const pastDue = customer === "cus_integration_playground_past_due";
    return HttpResponse.json({
      object: "list",
      data:
        active || pastDue
          ? [
              {
                id: "sub_integration_checkout",
                status: pastDue ? "past_due" : "active",
                items: {
                  data: [{ price: { id: "price_integration_monthly" } }],
                },
              },
            ]
          : [],
      has_more: false,
    });
  }),
  http.get("*/v1/checkout/sessions/cs_test_integration_catalog_importer", () =>
    HttpResponse.json({
      id: "cs_test_integration_catalog_importer",
      object: "checkout.session",
      created: 1_700_000_000,
      customer: {
        id: "cus_integration_catalog_importer",
        object: "customer",
        email: "importer@example.test",
      },
      metadata: {
        billing_choice: "stripe_checkout_upsell",
        entry_source: "catalog_importer",
        import_id: "integration-catalog-import",
        membership_currency: "usd",
        membership_product_id: "prod_integration_membership",
        return_to: "/catalog-importer",
        source: "catalog_importer",
      },
      subscription: {
        id: "sub_integration_catalog_importer",
        object: "subscription",
        status: "active",
      },
    }),
  ),
  http.get(
    "*/v1/checkout/sessions/cs_test_integration_catalog_importer/line_items",
    () =>
      HttpResponse.json({
        object: "list",
        data: [
          {
            id: "li_integration_membership",
            object: "item",
            price: {
              id: "price_integration_annual",
              object: "price",
              active: true,
              currency: "usd",
              product: "prod_integration_membership",
              recurring: { interval: "year", interval_count: 1 },
              type: "recurring",
              unit_amount: 7999,
              unit_amount_decimal: "7999",
            },
            quantity: 1,
          },
        ],
        has_more: false,
      }),
  ),
];
