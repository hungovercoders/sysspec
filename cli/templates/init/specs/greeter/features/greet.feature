Feature: Greeting
  The starter contract. Replace it with real behaviour. Every schema
  element must be named in a scenario, every operation has a scenario
  tagged @operation:<its name>, and the linter rejects references to
  events this service neither owns nor consumes.

  @operation:greet_v1 @operation:publish_greeter_greeted_v1
  Scenario: Greeting a name is accepted and its event is published
    When the name "Ada" is greeted via greet_v1
    Then the response status is 201
    And the greeting carries the greeting_id, name and greeted_at
    And a "greeter_greeted_v1" event is published on "greeter.greeted.v1"

  @operation:greet_v1
  Scenario: An empty name is refused
    When an empty name is greeted via greet_v1
    Then the response status is 400
    And the problem body carries an error_code and message

  @operation:get_greeting_v1
  Scenario: A greeting can be fetched by its id
    Given the name "Ada" was greeted via greet_v1
    When the greeting is fetched by greeting_id via get_greeting_v1
    Then the response status is 200
    And the greeting carries the greeting_id, name and greeted_at

  @operation:get_greeting_v1
  Scenario: Fetching an unknown greeting returns 404
    When an unknown greeting_id is fetched via get_greeting_v1
    Then the response status is 404
    And the problem body carries an error_code and message

  @operation:get_greeting_v1
  Scenario: Fetching with a greeting_id that is not a UUID is refused
    When the greeting_id "not-a-uuid" is fetched via get_greeting_v1
    Then the response status is 400
    And the problem body carries an error_code and message

  @operation:publish_greeter_greeted_v1
  Scenario: A greeting is published as a CloudEvents envelope
    When the name "Ada" is greeted
    Then a "greeter_greeted_v1" event is published on "greeter.greeted.v1"
    And the envelope carries specversion "1.0", a unique id, a subject and a time
    And the envelope source is /greeter with datacontenttype "application/json"
    And its type is __ORG__.greeter.greeted.v1
    And the data carries the greeting_id, name and greeted_at
    And handlers dedupe on the envelope id
