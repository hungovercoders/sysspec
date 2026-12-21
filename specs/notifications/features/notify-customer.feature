Feature: Telling a customer about their order
  As a customer
  I want to hear when my order is paid for and when it ships
  So that I am never left wondering

  Background:
    Given an "order_placed_v2" event arrived on "orders.placed.v2" for order "o-1" of customer "c-1001"

  @operation:receive_order_placed_v2 @operation:receive_payment_settled_v2
  Scenario: A settled payment is confirmed to the customer
    When a "payment_settled_v2" event arrives on "payments.settled.v2" for order "o-1" of 2500 pence
    Then customer "c-1001" is told that 2500 pence was received for order "o-1"

  @operation:receive_order_placed_v2 @operation:receive_order_shipped_v1
  Scenario: A shipped order is announced to the customer
    When an "order_shipped_v1" event arrives on "fulfilment.shipped.v1" for order "o-1" with carrier "Royal Mail" and tracking reference "RM-123"
    Then customer "c-1001" is told that order "o-1" is on its way
    And the notification carries the carrier "Royal Mail" and tracking reference "RM-123"

  @operation:receive_payment_settled_v2 @operation:receive_order_shipped_v1
  Scenario Outline: A replayed event tells the customer nothing new
    Given a "<message>" event for order "o-1" has already been handled
    When the same envelope id arrives again
    Then customer "c-1001" is not told a second time

    Examples:
      | message            |
      | payment_settled_v2 |
      | order_shipped_v1   |

  @operation:receive_payment_settled_v2 @operation:receive_order_shipped_v1
  Scenario Outline: News of an order Notifications has not seen placed waits
    When a "<message>" event arrives for an order that has not been seen placed
    Then nobody is told yet
    And the customer is told once the order's "order_placed_v2" event arrives

    Examples:
      | message            |
      | payment_settled_v2 |
      | order_shipped_v1   |
