CREATE TABLE public.monthly_budgets (
  user_id UUID PRIMARY KEY,
  monthly_limit NUMERIC(12,2) NOT NULL CHECK (monthly_limit > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.monthly_budgets TO authenticated;
GRANT ALL ON public.monthly_budgets TO service_role;

ALTER TABLE public.monthly_budgets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own monthly budget"
  ON public.monthly_budgets FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users can create their own monthly budget"
  ON public.monthly_budgets FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own monthly budget"
  ON public.monthly_budgets FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own monthly budget"
  ON public.monthly_budgets FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
