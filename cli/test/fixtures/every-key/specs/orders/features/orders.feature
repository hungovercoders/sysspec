Feature: Orders starter
  The starter contract. Replace it with real behaviour. Every schema
  element must be named in a scenario, every operation has a scenario
  tagged @operation:<its name>, and the linter rejects references to
  events this service neither owns nor consumes.

  @operation:create_order_v1 @operation:publish_order_created_v1
  Scenario: Recording a name is accepted and its event is published
    When the name "Ada" is recorded via create_order_v1
    Then the response status is 201
    And the order carries the order_id, name and created_at
    And a "order_created_v1" event is published on "orders.created.v1"

  @operation:create_order_v1 @rule:commerce.order.has-a-name
  Scenario: An empty name is refused
    When an empty name is recorded via create_order_v1
    Then the response status is 400
    And the problem body carries an error_code and message

  @operation:get_order_v1
  Scenario: A record can be fetched by its id
    Given the name "Ada" was recorded via create_order_v1
    When it is fetched by order_id via get_order_v1
    Then the response status is 200
    And the order carries the order_id, name and created_at

  @operation:get_order_v1
  Scenario: Fetching an unknown id returns 404
    When an unknown order_id is fetched via get_order_v1
    Then the response status is 404
    And the problem body carries an error_code and message

  @operation:get_order_v1
  Scenario: Fetching with an id that is not a UUID is refused
    When the order_id "not-a-uuid" is fetched via get_order_v1
    Then the response status is 400
    And the problem body carries an error_code and message

  @operation:publish_order_created_v1
  Scenario: The event is published as a CloudEvents envelope
    When the name "Ada" is recorded
    Then a "order_created_v1" event is published on "orders.created.v1"
    And the envelope carries specversion "1.0", a unique id, a subject and a time
    And the envelope source is /orders with datacontenttype "application/json"
    And its type is com.acme.orders.created.v1
    And the data carries the order_id, name and created_at
    And handlers dedupe on the envelope id

  Scenario: Each record is kept as a row
    When the name "Ada" is recorded
    Then the orders table holds a row with its order_id, name and created_at
