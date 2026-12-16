/**
 * A refusal a person can act on: an HTTP status, a code the screens translate
 * (errors.<CODE>), and any figure the message needs. Handlers answer with it
 * instead of a bare 500, which the screens can only show as "something went wrong".
 */
export class RuleError extends Error {
  constructor(status, code, message, fields = null) {
    super(message);
    this.status = status;
    this.ruleCode = code;
    this.fields = fields;
  }
}
