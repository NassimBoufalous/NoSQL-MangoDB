#!/usr/bin/env python3
"""
watch_primary.py — surveille en continu qui est PRIMARY dans le Replica Set
et affiche un horodatage relatif à chaque changement.

Usage :
    python watch_primary.py                # se connecte via mongo2 par défaut
    python watch_primary.py mongo3         # se connecte via un autre nœud
    python watch_primary.py localhost:27018

Interrogé toutes les 300 ms comme demandé dans l'énoncé (Partie 3.1).
"""
import sys
import time
from datetime import datetime

from pymongo import MongoClient
from pymongo.errors import PyMongoError

DEFAULT_HOST = "mongo2:27017"
POLL_INTERVAL_S = 0.3


def main():
    host = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_HOST
    if ":" not in host:
        host = f"{host}:27017"

    uri = f"mongodb://{host}/?replicaSet=rs0&directConnection=false&serverSelectionTimeoutMS=1000"
    print(f"[watch_primary] connexion via {host} — Ctrl+C pour arrêter")

    client = MongoClient(uri)
    start = time.monotonic()
    last_primary = None

    while True:
        now_rel = time.monotonic() - start
        wall = datetime.now().strftime("%H:%M:%S.%f")[:-3]
        try:
            status = client.admin.command("replSetGetStatus")
            primary = None
            for m in status["members"]:
                if m["stateStr"] == "PRIMARY":
                    primary = m["name"]
                    break

            if primary != last_primary:
                if primary is None:
                    print(f"[{wall}] t+{now_rel:7.3f}s  >>> AUCUN PRIMARY (élection en cours) <<<")
                else:
                    print(f"[{wall}] t+{now_rel:7.3f}s  >>> PRIMARY = {primary} <<<")
                last_primary = primary

        except PyMongoError as e:
            wall = datetime.now().strftime("%H:%M:%S.%f")[:-3]
            if last_primary is not None:
                print(f"[{wall}] t+{now_rel:7.3f}s  >>> AUCUN PRIMARY joignable ({type(e).__name__}) <<<")
                last_primary = None

        time.sleep(POLL_INTERVAL_S)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n[watch_primary] arrêt demandé.")