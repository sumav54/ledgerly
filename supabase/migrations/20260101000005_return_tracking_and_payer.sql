ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS due_date DATE;

ALTER TABLE public.settlements
  ADD COLUMN IF NOT EXISTS debt_id UUID,
  ADD COLUMN IF NOT EXISTS applied_to_debt BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE public.debt_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  expense_id UUID REFERENCES public.expenses (id) ON DELETE SET NULL,
  from_person TEXT NOT NULL,
  to_person TEXT NOT NULL,
  total_amount NUMERIC(12,2) NOT NULL CHECK (total_amount > 0),
  cash_returned_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cash_returned_amount >= 0),
  returned_amount NUMERIC(12,2) NOT NULL DEFAULT 0
    CHECK (returned_amount >= 0 AND returned_amount <= total_amount),
  remaining_amount NUMERIC(12,2)
    GENERATED ALWAYS AS (total_amount - returned_amount) STORED,
  due_date DATE,
  status TEXT GENERATED ALWAYS AS (
    CASE WHEN returned_amount >= total_amount THEN 'settled' ELSE 'pending' END
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (cash_returned_amount <= returned_amount)
);

CREATE UNIQUE INDEX debt_entries_expense_people_unique
  ON public.debt_entries (expense_id, from_person, to_person)
  WHERE expense_id IS NOT NULL;
CREATE INDEX debt_entries_user_due_date_idx
  ON public.debt_entries (user_id, due_date)
  WHERE returned_amount < total_amount;
CREATE INDEX debt_entries_expense_idx ON public.debt_entries (expense_id);

ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_debt_id_fkey
  FOREIGN KEY (debt_id) REFERENCES public.debt_entries (id) ON DELETE SET NULL;

GRANT SELECT ON public.debt_entries TO authenticated;
GRANT UPDATE (due_date) ON public.debt_entries TO authenticated;
GRANT ALL ON public.debt_entries TO service_role;
ALTER TABLE public.debt_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own debt entries" ON public.debt_entries
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users update due dates on own debt entries" ON public.debt_entries
  FOR UPDATE TO authenticated USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

WITH split_debts AS (
  SELECT
    e.id AS expense_id,
    e.user_id,
    COALESCE(NULLIF(e.paid_by, ''), 'You') AS to_person,
    split.value ->> 'person' AS from_person,
    SUM((split.value ->> 'share')::NUMERIC(12,2)) AS total_amount,
    e.due_date,
    MIN(e.spent_at) AS created_at
  FROM public.expenses AS e
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(e.splits) = 'array' THEN e.splits
      ELSE '[]'::jsonb
    END
  ) AS split(value)
  WHERE NULLIF(split.value ->> 'person', '') IS NOT NULL
    AND split.value ->> 'person' <> COALESCE(NULLIF(e.paid_by, ''), 'You')
    AND COALESCE(NULLIF(split.value ->> 'share', '')::NUMERIC, 0) > 0
  GROUP BY e.id, e.user_id, e.paid_by, split.value ->> 'person', e.due_date
)
INSERT INTO public.debt_entries (
  user_id, expense_id, from_person, to_person, total_amount, due_date, created_at
)
SELECT user_id, expense_id, from_person, to_person, total_amount, due_date, created_at
FROM split_debts;

WITH payments AS (
  SELECT user_id, from_person, to_person, SUM(amount)::NUMERIC(12,2) AS amount
  FROM public.settlements
  GROUP BY user_id, from_person, to_person
),
ranked_debts AS (
  SELECT
    d.id,
    d.total_amount,
    COALESCE(p.amount, 0) AS paid_amount,
    COALESCE(
      SUM(d.total_amount) OVER (
        PARTITION BY d.user_id, d.from_person, d.to_person
        ORDER BY d.created_at, d.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS earlier_amount
  FROM public.debt_entries AS d
  LEFT JOIN payments AS p
    ON p.user_id = d.user_id
    AND p.from_person = d.from_person
    AND p.to_person = d.to_person
),
allocated_returns AS (
  SELECT
    id,
    LEAST(total_amount, GREATEST(paid_amount - earlier_amount, 0)) AS returned_amount
  FROM ranked_debts
)
UPDATE public.debt_entries AS d
SET returned_amount = r.returned_amount
FROM allocated_returns AS r
WHERE r.id = d.id;

WITH cash_payments AS (
  SELECT user_id, from_person, to_person, SUM(amount)::NUMERIC(12,2) AS amount
  FROM public.settlements
  WHERE method <> 'loop'
  GROUP BY user_id, from_person, to_person
),
ranked_debts AS (
  SELECT
    d.id,
    d.total_amount,
    COALESCE(p.amount, 0) AS paid_amount,
    COALESCE(
      SUM(d.total_amount) OVER (
        PARTITION BY d.user_id, d.from_person, d.to_person
        ORDER BY d.created_at, d.id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS earlier_amount
  FROM public.debt_entries AS d
  LEFT JOIN cash_payments AS p
    ON p.user_id = d.user_id
    AND p.from_person = d.from_person
    AND p.to_person = d.to_person
  WHERE d.expense_id IS NOT NULL
),
allocated_cash_returns AS (
  SELECT
    id,
    LEAST(total_amount, GREATEST(paid_amount - earlier_amount, 0)) AS cash_returned_amount
  FROM ranked_debts
)
UPDATE public.debt_entries AS d
SET cash_returned_amount = r.cash_returned_amount
FROM allocated_cash_returns AS r
WHERE r.id = d.id;

WITH payments AS (
  SELECT user_id, from_person, to_person, SUM(amount)::NUMERIC(12,2) AS amount
  FROM public.settlements
  GROUP BY user_id, from_person, to_person
),
debt_totals AS (
  SELECT user_id, from_person, to_person, SUM(total_amount)::NUMERIC(12,2) AS amount
  FROM public.debt_entries
  WHERE expense_id IS NOT NULL
  GROUP BY user_id, from_person, to_person
)
INSERT INTO public.debt_entries (user_id, from_person, to_person, total_amount)
SELECT
  p.user_id,
  p.to_person,
  p.from_person,
  p.amount - COALESCE(d.amount, 0)
FROM payments AS p
LEFT JOIN debt_totals AS d
  ON d.user_id = p.user_id
  AND d.from_person = p.from_person
  AND d.to_person = p.to_person
WHERE p.amount > COALESCE(d.amount, 0);

UPDATE public.settlements SET applied_to_debt = true;

CREATE OR REPLACE FUNCTION public.create_debt_entries_from_expense()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.debt_entries (
    user_id, expense_id, from_person, to_person, total_amount, due_date, created_at
  )
  SELECT
    NEW.user_id,
    NEW.id,
    split.value ->> 'person',
    COALESCE(NULLIF(NEW.paid_by, ''), 'You'),
    (split.value ->> 'share')::NUMERIC(12,2),
    NEW.due_date,
    NEW.spent_at
  FROM jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(NEW.splits) = 'array' THEN NEW.splits
      ELSE '[]'::jsonb
    END
  ) AS split(value)
  WHERE NULLIF(split.value ->> 'person', '') IS NOT NULL
    AND split.value ->> 'person' <> COALESCE(NULLIF(NEW.paid_by, ''), 'You')
    AND COALESCE(NULLIF(split.value ->> 'share', '')::NUMERIC, 0) > 0
  ON CONFLICT (expense_id, from_person, to_person) WHERE expense_id IS NOT NULL
  DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER expenses_create_debt_entries
  AFTER INSERT ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.create_debt_entries_from_expense();

CREATE OR REPLACE FUNCTION public.record_debt_returns(p_returns JSONB, p_method TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item JSONB;
  v_debt public.debt_entries%ROWTYPE;
  v_debt_id UUID;
  v_amount NUMERIC(12,2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required';
  END IF;
  IF p_method NOT IN ('return', 'loop') THEN
    RAISE EXCEPTION 'Unsupported debt settlement method';
  END IF;
  IF jsonb_typeof(p_returns) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_returns) = 0 THEN
    RAISE EXCEPTION 'At least one debt return is required';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_returns) AS item(value) LOOP
    v_debt_id := (v_item ->> 'debt_id')::UUID;
    v_amount := ROUND((v_item ->> 'amount')::NUMERIC, 2);
    IF v_amount IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Return amount must be greater than zero';
    END IF;

    SELECT * INTO v_debt
    FROM public.debt_entries
    WHERE id = v_debt_id AND user_id = auth.uid()
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Debt entry not found';
    END IF;
    IF v_amount > v_debt.remaining_amount THEN
      RAISE EXCEPTION 'Return amount exceeds the remaining balance';
    END IF;

    UPDATE public.debt_entries
    SET returned_amount = returned_amount + v_amount,
        cash_returned_amount = cash_returned_amount
          + CASE WHEN p_method = 'return' THEN v_amount ELSE 0 END
    WHERE id = v_debt.id;

    INSERT INTO public.settlements (
      user_id, from_person, to_person, amount, method, debt_id, applied_to_debt
    )
    VALUES (
      v_debt.user_id, v_debt.from_person, v_debt.to_person,
      v_amount, p_method, v_debt.id, true
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.record_debt_returns(JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_debt_returns(JSONB, TEXT) TO authenticated;
