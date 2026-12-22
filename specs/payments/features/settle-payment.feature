Feature: Settling a payment
  As the team that takes the money for an order
  I want settlement announced once, and only when it is final
  So that an order is never treated as paid for money that can still go back

  Settlement is terminal. Authorisation is not.

  @operation:publish_payment_settled_v2 @rule:payments.payment.settles-once
  Scenario: Settlement emits exactly one event
    Given an authorised payment of 2500 pence for an order
    When the processor confirms settlement
    Then a "payment_settled_v2" event is published on "payments.settled.v2"
    And the event data amount_pence is 2500

  @operation:publish_payment_settled_v2
  Scenario: Settlement events are CloudEvents envelopes
    Given an authorised payment of 1000 pence for an order
    When the processor confirms settlement
    Then a "payment_settled_v2" event is published on "payments.settled.v2"
    And the envelope carries specversion "1.0", a unique id and a time
    And the envelope source is /payments and its type is com.hungovercoders.payments.settled.v2
    And the envelope subject is the payment_id, with datacontenttype "application/json"
    And the data carries the payment_id, order_id, settled_at and amount_pence
    And handlers dedupe on the envelope id

  @operation:publish_payment_settled_v2 @operation:receive_order_placed_v2
  Scenario: Settlement is anchored to an observed order placement
    Given an "order_placed_v2" event arrived on "orders.placed.v2" for an order
    When the payment for that order is authorised and the processor confirms settlement
    Then the "payment_settled_v2" event's order_id is that order's order_id

  @operation:publish_payment_settled_v2 @rule:payments.payment.settles-once
  Scenario: Duplicate settlement callbacks are idempotent
    Given a payment has already settled
    When the processor sends the settlement callback for that payment again
    Then no second "payment_settled_v2" event is published

  @operation:publish_payment_settled_v2 @rule:payments.payment.settlement-is-terminal
  Scenario: A reversal after authorisation does not emit settlement
    Given an authorised payment for an order
    When the authorisation is reversed
    Then no "payment_settled_v2" event is published for that payment
