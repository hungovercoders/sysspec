Feature: Posting an entry
  An entry is an amount in a currency against an account.

  @operation:postEntry_v1
  Scenario: An entry is posted
    When an entry of 12.50 GBP is posted with accountId "a-1"
    Then the response carries an entryId, the accountId, the amount and the currencyCode

  @operation:postEntry_v1
  Scenario: An entry in a currency the ledger does not hold is refused
    When an entry of 12.50 USD is posted with accountId "a-1"
    Then the response status is 400

  @operation:announceEntryPosted
  Scenario: A posted entry is announced
    When an entry of 12.50 GBP is posted with accountId "a-1"
    Then an EntryPosted message is sent on ledger/entryPosted
    And it carries the entryId, accountId, amount, currencyCode and postedAt
