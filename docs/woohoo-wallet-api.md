# Woohoo wallet API notes

Observed Woohoo endpoints for OTP login and gift-card wallet operations, captured from browser
network requests (December 2026). Woohoo publishes no public consumer API documentation, so any of
this can change without notice.

- Website: `https://www.woohoo.in`
- Wallet GraphQL endpoint: `https://wallet.woohoo.in/api/v1/graphql`

> **Security:** Never commit or log real JWTs, cookies, phone numbers, OTPs, reCAPTCHA tokens, card
> numbers, or PINs.

## Authentication (OTP login — reCAPTCHA v3 gated)

Both login steps require a `captchaResponse` (`captchaType: "V3"`).

1. **Request OTP:** `POST https://www.woohoo.in/proxy/locale/en-in/v3/otp/login_otp`
   ```json
   {
     "value": "<+91XXXXXXXXXX>",
     "token": "",
     "captchaResponse": "<recaptcha-v3-token>",
     "captchaType": "V3"
   }
   ```
   Returns a short-lived `otp_token` (JWT).

2. **Verify OTP & log in:** `POST https://www.woohoo.in/proxy/locale/en-in/login`
   ```json
   {
     "email": "<+91XXXXXXXXXX>",
     "otp": "<6-digit-otp>",
     "otp_token": "<otp-jwt>",
     "captchaResponse": "<recaptcha-v3-token>",
     "captchaType": "V3",
     "deviceSessionId": "<hex-id>"
   }
   ```

After login, subsequent wallet calls use these three headers:

- `authorization: Bearer <rs256-jwt>` (issuer `gcmb2c`, audience `woohoowallet`, **TTL ~24 hours**)
- `x-auth-token: <hs256-jwt>` (**TTL ~24 hours + 10 min**)
- `x-user-email: <+91XXXXXXXXXX>`

## Wallet GraphQL operations (no CAPTCHA)

All requests are `POST https://wallet.woohoo.in/api/v1/graphql` with `content-type: application/json`
and the three auth headers above.

### Add card to wallet

```graphql
mutation AddCard($cardNumber: String!, $cardPin: String!) {
  addCardToWallet(cardNumber: $cardNumber, cardPin: $cardPin) {
    message
    card
  }
}
```

Variables:

```json
{
  "cardNumber": "<16-digit-card-number>",
  "cardPin": "<6-digit-pin>"
}
```

### List wallet groups

```graphql
mutation getWalletGroups($limit: Int, $offset: Int, $cardsOf: String, $paymentMethod: String) {
  getWalletGroups(limit: $limit, offset: $offset, cardsOf: $cardsOf, paymentMethod: $paymentMethod) {
    totalNoOfGroups
    paymentMethod
    groups
  }
}
```

Variables:

```json
{
  "limit": 20,
  "offset": 0,
  "cardsOf": "ACTIVE",
  "paymentMethod": "woohoo"
}
```

### List wallet brand cards

```graphql
query getWalletPaymentCards($limit: Int!, $offset: Int!, $cardsOf: [String!]!, $paymentMethod: String!) {
  getWalletPaymentCards(limit: $limit, offset: $offset, cardsOf: $cardsOf, paymentMethod: $paymentMethod) {
    data
    status
    err
    code
    message
  }
}
```

Variables:

```json
{
  "limit": 10,
  "offset": 0,
  "cardsOf": ["ACTIVE"],
  "paymentMethod": "brand_cards"
}
```

Response shape (sanitized; paginate with `offset` until `offset + limit >= totalNoOfCards`):

```json
{
  "data": {
    "getWalletPaymentCards": {
      "data": {
        "cards": [
          {
            "cardId": "<uuid>",
            "cardNumber": "<16-digit-card-number>",
            "amount": "<remaining-balance-string>",
            "cardActivatedAmount": "<initial-amount-string>",
            "expiry": "<YYYY-MM-DDTHH:MM:SS+00:00>",
            "balanceUpdatedOn": "<YYYY-MM-DDTHH:MM:SS.ffffff+00:00>",
            "balanceCheck": true,
            "cardStatus": "ACTIVATED",
            "status": "Active",
            "orderMode": "",
            "paymentGroup": {
              "code": "<brand-code>",
              "name": "<Brand Name>",
              "thumbnail": "<url>"
            },
            "product": {
              "image": {},
              "name": ""
            }
          }
        ],
        "paymentMethod": {
          "code": "brand_cards",
          "name": "Brand Gift Card",
          "showBalance": true
        },
        "totalNoOfCards": 16
      },
      "status": true,
      "err": null,
      "code": null,
      "message": null
    }
  }
}
```

Key mapping notes:

- Match `cards[].cardNumber` against the first token (`number`) of a decrypted two-token voucher code (`<number> <6-digit-pin>`).
- Convert `cards[].expiry` (UTC ISO timestamp) to `Asia/Kolkata` `YYYY-MM-DD` when storing in `app.benefit_instances.expiry_date`.
- `cards[].amount` is the current remaining balance; `cards[].cardActivatedAmount` is the initial face value.

## Open questions

- Exact JSON shape of `addCardToWallet.card` (whether it already includes expiry date and balance).
- Exact JSON shape of `getWalletGroups.groups`.
- Whether a silent token refresh endpoint exists before the ~24-hour JWT expiry.
