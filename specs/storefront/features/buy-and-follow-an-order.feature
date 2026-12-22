Feature: Buying something and following the order
  As a customer of the shop
  I want to place an order and see what has become of it
  So that I know it was taken, paid for and sent

  A journey crosses the services the storefront calls. Each scenario is
  tagged with the operations it takes; what each operation promises is
  stated in that service's own feature files.

  @operation:place_order_v5 @operation:get_order_v5
  Scenario: A customer places an order and sees it was taken
    Given a customer has 2 units of "SKU-RED" at 1250 pence in their basket
    When they check out
    Then they are shown an order confirmation with the order's id and a total of 2500 pence
    And looking the order up shows it as "placed"

  @operation:place_order_v5 @operation:get_order_v5
  Scenario: The customer sees the order paid once the payment settles
    Given a customer has placed an order
    When the payment for that order settles
    Then looking the order up shows it as "paid"

  @operation:get_order_v5 @operation:get_shipment_v1
  Scenario: The customer sees the order shipped, with how to track it
    Given a customer's order has been paid for
    When the order is shipped with carrier "Royal Mail" and tracking reference "RM-123"
    Then looking the order up shows that it has shipped
    And they are shown the carrier "Royal Mail" and tracking reference "RM-123"

  @operation:get_order_v5 @operation:get_shipment_v1
  Scenario: An order that has not shipped yet says so
    Given a customer's order has been paid for
    When they look the order up before it has shipped
    Then they are shown that it has not shipped yet

  @operation:get_order_v5
  Scenario: An order that does not exist is not shown
    When a customer follows a link to an order that does not exist
    Then they are told the order was not found
