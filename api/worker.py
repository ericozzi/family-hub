import os
import time

from .google_sync import sync_all_connections


INTERVAL_SECONDS = 5 * 60


def run_once() -> None:
    try:
        result = sync_all_connections()
        print(f"Google sync maintenance: {result}", flush=True)
    except Exception as error:
        print(f"Google sync maintenance failed: {error}", flush=True)


if __name__ == "__main__":
    run_once()
    while True:
        time.sleep(INTERVAL_SECONDS)
        run_once()
