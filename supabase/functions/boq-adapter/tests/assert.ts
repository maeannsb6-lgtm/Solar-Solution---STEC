// Minimal, dependency-free assertion helpers so the test suite never needs network access to
// fetch a std-library import (deno.land/std) just to run offline, pure-function tests.

export function assert(cond: unknown, message = 'Assertion failed'): asserts cond {
  if (!cond) throw new Error(message);
}

export function assertEquals<T>(actual: T, expected: T, message?: string): void {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  if (!same) {
    throw new Error(
      (message ? message + '\n' : '') + `Expected: ${JSON.stringify(expected)}\nActual:   ${JSON.stringify(actual)}`,
    );
  }
}

export function assertGreater(actual: number, expected: number, message?: string): void {
  if (!(actual > expected)) {
    throw new Error((message ? message + '\n' : '') + `Expected ${actual} > ${expected}`);
  }
}
