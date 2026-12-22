Feature: Placing an order
  As a customer
  I want to place an order
  So that it is fulfilled once payment settles

  These scenarios are acceptance criteria, not suggestions. An
  implementation that fails any of them is wrong. If a scenario is
  itself wrong, that is a versioned change to this file.

  Background:
    Given the customer "c-1001" exists

  @operation:place_order_v5 @operation:publish_order_placed_v2
  Scenario: A valid order is accepted and its event is guaranteed
    When the customer places an order for 2 units of "SKU-RED" at 1250 pence
    Then the response status is 201
    And the order status is "placed"
    And the order total is 2500 pence
    And an "order_placed_v2" event is guaranteed to be published for the order

  @operation:place_order_v5 @operation:publish_order_placed_v2 @rule:commerce.order.event-with-order
  Scenario: The order and its event succeed or fail together
    Given event publication is unavailable
    When the customer places an order for 1 unit of "SKU-RED" at 1250 pence
    Then the response status is 201
    And the "order_placed_v2" event is published once publication recovers
    And no order ever exists without its "order_placed_v2" event

  @operation:place_order_v5
  Scenario: Replaying an idempotency key returns the original order
    Given the customer placed an order with "Idempotency-Key" header "idem-99"
    When the same request is retried with "Idempotency-Key" header "idem-99"
    Then the response status is 201
    And the same order_id is returned
    And no second "order_placed_v2" event is published

  @operation:place_order_v5
  Scenario: A conflicting body on a used idempotency key is rejected
    Given the customer placed an order with "Idempotency-Key" header "idem-99"
    When a different order body is sent with "Idempotency-Key" header "idem-99"
    Then the response status is 409
    And the problem body carries an error_code and message

  @operation:publish_order_placed_v2
  Scenario: Order events are CloudEvents envelopes
    When the customer places an order for 2 units of "SKU-RED" at 1250 pence
    Then an "order_placed_v2" event is published on "orders.placed.v2"
    And the envelope carries specversion "1.0", a unique id and a time
    And the envelope source is /orders and its type is com.hungovercoders.orders.placed.v2
    And the envelope subject is the order_id, with datacontenttype "application/json"
    And the data carries the order_id, customer_id, placed_at and total_pence
    And handlers dedupe on the envelope id, not the natural key

  @operation:publish_order_cancelled_v2
  Scenario: Cancellation is a CloudEvents envelope too
    Given the customer placed an order
    When the order is cancelled because "out_of_stock"
    Then an "order_cancelled_v2" event is published on "orders.cancelled.v2"
    And its data carries the order_id, cancelled_at and reason

  @operation:publish_order_cancelled_v2
  Scenario Outline: An order is only cancelled for a declared reason
    Given the customer placed an order
    When the order is cancelled because "<reason>"
    Then the cancellation is accepted and records that reason
    And a reason outside this list is rejected

    Examples:
      | reason           | meaning                                          |
      | customer_request | the customer asked for the order to be cancelled |
      | payment_failed   | no payment settled inside the window             |
      | out_of_stock     | the order cannot be fulfilled from stock         |

  @operation:receive_payment_settled_v2
  Scenario: A settled payment marks the order paid
    Given the customer placed an order
    When a "payment_settled_v2" event arrives on "payments.settled.v2" for that order_id
    Then the order status is "paid"
    And replaying the same envelope id does not change the order again

  @operation:get_order_v5
  Scenario: An order can be fetched by its id
    Given the customer placed an order via place_order_v5
    When the order is fetched by order_id via get_order_v5
    Then the response status is 200
    And the order carries the order_id, customer_id, status and total_pence

  @operation:get_order_v5
  Scenario: Fetching an unknown order returns 404
    When an unknown order_id is fetched via get_order_v5
    Then the response status is 404
    And the problem body carries an error_code and message

  @operation:get_order_v5
  Scenario: Fetching with an order_id that is not a UUID is refused
    When the order_id "not-a-uuid" is fetched via get_order_v5
    Then the response status is 400
    And the problem body carries an error_code and message

  @operation:place_order_v5 @rule:commerce.order.at-least-one-line
  Scenario Outline: Orders must have at least one valid line
    When the customer places an order with <lines>
    Then the response status is 400
    And the problem body carries an error_code and message

    Examples:
      | lines                       |
      | no lines                    |
      | a line quantity of 0        |
      | a negative unit_price_pence |
      | a line missing its sku      |
