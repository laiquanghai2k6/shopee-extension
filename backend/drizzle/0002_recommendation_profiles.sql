CREATE TABLE recommendation_profiles (
  product_id uuid PRIMARY KEY REFERENCES products(id),
  review_hash varchar(64) NOT NULL,
  sampled_count integer NOT NULL,
  source_review_count integer,
  profile jsonb NOT NULL,
  embedding jsonb,
  generated_at timestamptz NOT NULL DEFAULT now()
);
