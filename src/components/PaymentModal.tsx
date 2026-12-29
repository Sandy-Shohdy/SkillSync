import { useEffect, useRef, useState, type FormEvent } from "react";
import type { TestPaymentOutcome } from "../lib/api";
import { formatMoney } from "../lib/bookingDisplay";

interface PaymentModalProps {
  amount: number;
  currency: string;
  freelancerName: string;
  onClose: () => void;
  onPay: (outcome: TestPaymentOutcome) => Promise<void>;
}

const OUTCOMES = [
  { value: "success", label: "Successful payment" },
  { value: "declined", label: "Declined payment" },
  { value: "insufficient_funds", label: "Insufficient funds" },
] as const;

export default function PaymentModal({
  amount,
  currency,
  freelancerName,
  onClose,
  onPay,
}: PaymentModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const [outcome, setOutcome] = useState<TestPaymentOutcome>("success");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [paid, setPaid] = useState(false);
  const formattedAmount = formatMoney(amount, currency);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (paid) doneButton.current?.focus();
  }, [paid]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onPay(outcome);
      setPaid(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The test payment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="test-payment-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) onClose();
      }}
      className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-2xl border border-gray-200 bg-white p-6 text-gray-900 shadow-lg backdrop:bg-black/50 dark:border-gray-800 dark:bg-gray-900 dark:text-white"
    >
      {paid ? (
        <div className="text-center py-6">
          <h2 id="test-payment-title" className="text-lg font-bold" role="status">
            Test payment successful
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-300 mt-2">
            A test payment of {formattedAmount} was recorded for {freelancerName}.
            No money was charged.
          </p>
          <button
            ref={doneButton}
            type="button"
            onClick={onClose}
            className="w-full mt-6 py-2.5 rounded-xl bg-amber-500 text-gray-900 font-semibold hover:bg-amber-600 transition"
          >
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="test-payment-title" className="text-lg font-bold">
                Test payment for {freelancerName}
              </h2>
              <p className="text-gray-600 dark:text-gray-300 text-sm">{formattedAmount}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Close test payment"
              className="min-w-8 min-h-8 rounded text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              &times;
            </button>
          </div>

          <p className="mt-4 text-sm rounded-lg px-3 py-2 bg-blue-50 dark:bg-blue-900/20 text-blue-800 dark:text-blue-300">
            No card details are needed and no real money is charged.
          </p>

          <label className="block mt-4 text-sm font-medium">
            Test result
            <select
              value={outcome}
              disabled={submitting}
              onChange={(event) => {
                const option = OUTCOMES.find(({ value }) => value === event.target.value);
                if (option) setOutcome(option.value);
              }}
              className="mt-1.5 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            >
              {OUTCOMES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>

          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400 text-center mt-4">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-6 py-2.5 rounded-xl bg-amber-500 text-gray-900 font-semibold hover:bg-amber-600 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? "Running test payment..." : "Run test payment"}
          </button>
        </form>
      )}
    </dialog>
  );
}
