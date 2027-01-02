/**
 * Where a submitted run stands with the game's validator, which replays the
 * inputs recorded with the run and tells whether they give the same run.
 */
export enum RunValidationStatus {
  /** Waiting for a worker, or being validated by one. */
  PENDING = 0,
  /** The inputs give the run. */
  VALID = 1,
  /** The inputs give another run. */
  INVALID = 2,
  /** The file can't be a recording of the run, e.g. it is malformed. */
  REFUSED = 3,
  /** No validator can replay the file, e.g. its game build is too old. */
  UNSUPPORTED = 4,
  /** Validators kept failing on the file for reasons of their own. */
  ERROR = 5
}

/** The verdicts a validator gives, as its verdict file spells them. */
export enum RunValidatorVerdict {
  VALID = 'valid',
  INVALID = 'invalid',
  REFUSED = 'refused',
  UNSUPPORTED = 'unsupported',
  ERROR = 'error'
}

export const RunValidatorVerdictStatus: ReadonlyMap<
  RunValidatorVerdict,
  RunValidationStatus
> = new Map([
  [RunValidatorVerdict.VALID, RunValidationStatus.VALID],
  [RunValidatorVerdict.INVALID, RunValidationStatus.INVALID],
  [RunValidatorVerdict.REFUSED, RunValidationStatus.REFUSED],
  [RunValidatorVerdict.UNSUPPORTED, RunValidationStatus.UNSUPPORTED],
  [RunValidatorVerdict.ERROR, RunValidationStatus.ERROR]
]);

export enum RunValidationMode {
  /** Validation files sent with runs are dropped. */
  OFF = 'off',
  /** Runs are validated and the verdicts recorded, with no effect on runs. */
  SHADOW = 'shadow',
  /** As shadow, and a run that fails validation is reported to moderators. */
  REVIEW = 'review'
}

/** What a moderator made of a run that failed validation. */
export enum RunValidationReview {
  /** The run is legitimate and the validator got it wrong. */
  DESYNC = 1,
  /** The run was not played as its validation file says. */
  CHEATED = 2
}
