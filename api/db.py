import os
from contextlib import contextmanager
from typing import Iterator

import psycopg

WORKSPACE_ID = "00000000-0000-0000-0000-000000000001"


@contextmanager
def connection() -> Iterator[psycopg.Connection]:
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        yield conn
