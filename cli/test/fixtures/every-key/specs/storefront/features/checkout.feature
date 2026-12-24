Feature: Checkout
  What a customer does in the shop, across the services it calls.

  @operation:create_order_v1 @operation:get_order_v1
  Scenario: A customer places an order and sees it
    Given a customer has chosen what to buy
    When they place the order
    Then the shop shows them the order they placed
