Feature: Shipping an order
  As the warehouse
  I want to record that an order has shipped
  So that everyone who cares is told once, and only once

  @operation:receive_order_placed_v2 @operation:ship_order_v1 @operation:publish_order_shipped_v1
  Scenario: A placed order ships and its event is guaranteed
    Given an "order_placed_v2" event arrived on "orders.placed.v2" for order "o-1"
    When order "o-1" is marked shipped with carrier "Royal Mail" and tracking reference "RM-123"
    Then the response status is 201
    And the shipment carries the shipment_id, order_id, carrier, tracking_reference and shipped_at
    And an "order_shipped_v1" event is guaranteed to be published for the order

  @operation:publish_order_shipped_v1
  Scenario: Shipment events are CloudEvents envelopes
    Given an "order_placed_v2" event arrived on "orders.placed.v2" for order "o-2"
    When order "o-2" is marked shipped with carrier "Royal Mail" and tracking reference "RM-456"
    Then an "order_shipped_v1" event is published on "fulfilment.shipped.v1"
    And the envelope carries specversion "1.0", a unique id and a time
    And the envelope source is /fulfilment and its type is com.hungovercoders.fulfilment.shipped.v1
    And the envelope subject is the shipment_id, with datacontenttype "application/json"
    And the data carries the shipment_id, order_id, carrier, tracking_reference and shipped_at

  @operation:ship_order_v1 @rule:commerce.shipment.one-per-order
  Scenario: An order ships once
    Given order "o-1" has already shipped
    When order "o-1" is marked shipped again
    Then the response status is 409
    And the problem body carries an error_code and message
    And no second "order_shipped_v1" event is published

  @operation:ship_order_v1
  Scenario: An order Fulfilment has not seen placed cannot ship
    When an unknown order_id is marked shipped
    Then the response status is 404
    And the problem body carries an error_code and message

  @operation:receive_order_placed_v2
  Scenario: A replayed placement is taken once
    Given an "order_placed_v2" event arrived on "orders.placed.v2" for order "o-3"
    When the same envelope id arrives again
    Then order "o-3" is still known once, and can ship once

  @operation:ship_order_v1
  Scenario Outline: A shipment must say what shipped and how
    When a shipment is sent with <fault>
    Then the response status is 400
    And the problem body carries an error_code and message

    Examples:
      | fault                             |
      | an order_id that is not a UUID    |
      | no carrier                        |
      | an empty tracking_reference       |

  @operation:get_shipment_v1
  Scenario: A shipped order's shipment can be fetched by its order_id
    Given order "o-1" has already shipped with carrier "Royal Mail" and tracking reference "RM-123"
    When the shipment for order "o-1" is fetched via get_shipment_v1
    Then the response status is 200
    And the shipment carries the shipment_id, order_id, carrier, tracking_reference and shipped_at

  @operation:get_shipment_v1 @operation:receive_order_placed_v2
  Scenario: A placed order that has not shipped has no shipment
    Given an "order_placed_v2" event arrived on "orders.placed.v2" for order "o-5"
    When the shipment for order "o-5" is fetched via get_shipment_v1
    Then the response status is 404
    And the problem body carries an error_code and message

  @operation:get_shipment_v1
  Scenario: Fetching the shipment of an unknown order returns 404
    When the shipment for an unknown order_id is fetched via get_shipment_v1
    Then the response status is 404
    And the problem body carries an error_code and message

  @operation:get_shipment_v1
  Scenario: Fetching a shipment with an order_id that is not a UUID is refused
    When the shipment for order_id "not-a-uuid" is fetched via get_shipment_v1
    Then the response status is 400
    And the problem body carries an error_code and message
