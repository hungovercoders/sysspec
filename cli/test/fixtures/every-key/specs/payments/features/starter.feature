Feature: Payments starter
  The starter contract. Replace it with real behaviour. Every schema
  element must be named in a scenario, every operation has a scenario
  tagged @operation:<its name>, and the linter rejects references to
  events this service neither owns nor consumes.

  @operation:create_payment_v1
  Scenario: Recording a name is accepted
    When the name "Ada" is recorded via create_payment_v1
    Then the response status is 201
    And the payment carries the payment_id, name and created_at

  @operation:create_payment_v1
  Scenario: An empty name is refused
    When an empty name is recorded via create_payment_v1
    Then the response status is 400
    And the problem body carries an error_code and message

  @operation:get_payment_v1
  Scenario: A record can be fetched by its id
    Given the name "Ada" was recorded via create_payment_v1
    When it is fetched by payment_id via get_payment_v1
    Then the response status is 200
    And the payment carries the payment_id, name and created_at

  @operation:get_payment_v1
  Scenario: Fetching an unknown id returns 404
    When an unknown payment_id is fetched via get_payment_v1
    Then the response status is 404
    And the problem body carries an error_code and message

  @operation:get_payment_v1
  Scenario: Fetching with an id that is not a UUID is refused
    When the payment_id "not-a-uuid" is fetched via get_payment_v1
    Then the response status is 400
    And the problem body carries an error_code and message
