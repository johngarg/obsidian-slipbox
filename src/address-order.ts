export type DeckOrdering = "natural" | "lexicographic";

export interface AddressedPath {
  readonly address: string;
  readonly path: string;
}

export interface ValidAddress {
  readonly valid: true;
  readonly address: string;
}

export interface InvalidAddress {
  readonly valid: false;
  readonly message: string;
}

export type AddressValidation = ValidAddress | InvalidAddress;

function containsControlOrLineSeparator(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (
      codeUnit <= 0x1f ||
      (codeUnit >= 0x7f && codeUnit <= 0x9f) ||
      codeUnit === 0x2028 ||
      codeUnit === 0x2029
    ) {
      return true;
    }
  }
  return false;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isAsciiDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function digitEnd(value: string, start: number): number {
  let end = start + 1;
  while (end < value.length && isAsciiDigit(value.charCodeAt(end))) end++;
  return end;
}

function significantDigits(run: string): string {
  return run.startsWith("0") ? run.replace(/^0+/u, "") : run;
}

function compareNumericRuns(left: string, right: string): number {
  const a = significantDigits(left);
  const b = significantDigits(right);
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  if (a !== b) return compareCodeUnits(a, b);
  return Math.sign(left.length - right.length);
}

/** Compare exact strings by deterministic JavaScript/Unicode code-unit order. */
export function compareAddressesLexicographic(
  left: string,
  right: string,
): number {
  return compareCodeUnits(left, right);
}

/** Compare alternating ASCII digit and non-digit runs without bounded numbers. */
export function compareAddressesNatural(left: string, right: string): number {
  if (left === right) return 0;
  // Equal runs always have equal widths, including leading zeroes.
  const limit = Math.min(left.length, right.length);
  let i = 0;
  while (i < limit) {
    const a = left.charCodeAt(i);
    const b = right.charCodeAt(i);
    if (isAsciiDigit(a) && isAsciiDigit(b)) {
      const end = digitEnd(left, i);
      const comparison = compareNumericRuns(
        left.slice(i, end),
        right.slice(i, digitEnd(right, i)),
      );
      if (comparison !== 0) return comparison;
      i = end;
      continue;
    }
    if (a !== b) {
      // After shared text, a digit ends the shorter text run, even before punctuation.
      if (i > 0 && isAsciiDigit(a)) return -1;
      if (i > 0 && isAsciiDigit(b)) return 1;
      return a < b ? -1 : 1;
    }
    i++;
  }
  return left.length < right.length ? -1 : 1;
}

export function addressComparatorFor(
  ordering: DeckOrdering,
): (left: string, right: string) => number {
  return ordering === "lexicographic"
    ? compareAddressesLexicographic
    : compareAddressesNatural;
}

/** Interpret a proper address prefix according to the selected Deck ordering. */
export function isInferredAddressAncestor(
  parent: string,
  candidate: string,
  ordering: DeckOrdering,
): boolean {
  if (
    parent === "" ||
    candidate.length <= parent.length ||
    !candidate.startsWith(parent)
  ) {
    return false;
  }
  if (ordering === "lexicographic") {
    return true;
  }
  return !(
    isAsciiDigit(parent.charCodeAt(parent.length - 1)) &&
    isAsciiDigit(candidate.charCodeAt(parent.length))
  );
}

/** Deterministic vault-path comparison, independent of the host locale. */
export function compareVaultPaths(left: string, right: string): number {
  return compareCodeUnits(left, right);
}

/** Return the final path component without its final extension. */
function extensionlessFilename(path: string): string {
  const filename = path.slice(path.lastIndexOf("/") + 1);
  const extensionIndex = filename.lastIndexOf(".");
  return extensionIndex > 0 ? filename.slice(0, extensionIndex) : filename;
}

export function cardComparatorFor<T extends AddressedPath>(
  ordering: DeckOrdering,
): (left: T, right: T) => number {
  const compareAddress = addressComparatorFor(ordering);
  return (left, right) => {
    const addressComparison = compareAddress(left.address, right.address);
    if (addressComparison !== 0) {
      return addressComparison;
    }
    const filenameComparison = compareCodeUnits(
      extensionlessFilename(left.path),
      extensionlessFilename(right.path),
    );
    return filenameComparison !== 0
      ? filenameComparison
      : compareVaultPaths(left.path, right.path);
  };
}

/** Find the candidate's lower-bound position in an already ordered Deck. */
export function candidateInsertionIndex<T extends AddressedPath>(
  filed: readonly T[],
  candidate: AddressedPath,
  ordering: DeckOrdering,
): number {
  const compare = cardComparatorFor<AddressedPath>(ordering);
  let low = 0;
  let high = filed.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    const card = filed[middle];
    if (card !== undefined && compare(card, candidate) < 0) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

export function validateAddress(address: string): AddressValidation {
  if (address === "") {
    return { valid: false, message: "Enter an address." };
  }
  if (address.trim() !== address) {
    return {
      valid: false,
      message: "Address has leading or trailing whitespace.",
    };
  }
  if (containsControlOrLineSeparator(address)) {
    return {
      valid: false,
      message: "Address must be one line without control characters.",
    };
  }
  return { valid: true, address };
}

export function normalizeAddressInput(input: string): AddressValidation {
  return validateAddress(input.trim());
}
