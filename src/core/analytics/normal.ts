/**
 * High-precision standard normal distribution helpers for PSR and DSR.
 *
 * Φ(z) uses Abramowitz-Stegun 26.2.17 with explicit symmetry Φ(z) = 1 - Φ(-z) for z < 0.
 * Φ⁻¹(p) uses Peter J. Acklam's rational approximation (max relative error < 1.15e-9).
 */

export const EULER_MASCHERONI = 0.5772156649015329;

/**
 * Standard normal cumulative distribution function Φ(z).
 * Formula (z >= 0): Φ(z) = 1 - φ(z) * (b1*t + b2*t^2 + b3*t^3 + b4*t^4 + b5*t^5), t = 1 / (1 + p*z)
 * Symmetry (z < 0): Φ(z) = 1 - Φ(-z)
 */
export function standardNormalCdf(z: number): number {
  if (!Number.isFinite(z)) {
    if (z === Infinity) return 1;
    if (z === -Infinity) return 0;
    return NaN;
  }
  if (z === 0) return 0.5;
  if (z < 0) {
    return 1 - standardNormalCdf(-z);
  }
  const p = 0.2316419;
  const b1 = 0.31938153;
  const b2 = -0.356563782;
  const b3 = 1.781477937;
  const b4 = -1.821255978;
  const b5 = 1.330274429;
  const t = 1 / (1 + p * z);
  const pdf = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  const poly = (((b5 * t + b4) * t + b3) * t + b2) * t + b1;
  return 1 - pdf * t * poly;
}

/**
 * Inverse standard normal CDF Φ⁻¹(p) for 0 < p < 1 using Acklam's rational approximation.
 */
export function standardNormalInv(p: number): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) return NaN;

  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.38357751867269e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}
