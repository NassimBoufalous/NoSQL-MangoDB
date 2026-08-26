#!/usr/bin/env python3
"""
writer.py — insère un document par seconde dans census.heartbeat et journalise
chaque tentative (succès/échec) avec horodatage et primary courant.

Usage :
    python writer.py "mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true"

Options utiles à ajouter dans l'URI selon les questions du TP :
    &retryWrites=false          -> Q32
    &directConnection=true      -> Q29(d), force une connexion single-node (perd la
                                    découverte de topologie et donc le failover auto)
    &w=majority                 -> Q33(b), pour forcer un write concern majority

Ctrl+C pour arrêter proprement ; le script affiche alors le décompte final.
"""
import sys
import time
from datetime import datetime

from pymongo import MongoClient, WriteConcern
from pymongo.errors import PyMongoError, NotPrimaryError, ServerSelectionTimeoutError

DB_NAME = "census"
COLL_NAME = "heartbeat"
INTERVAL_S = 1.0
SERVER_SELECTION_TIMEOUT_MS = 5000


def get_current_primary(client):
    try:
        return str(client.primary) if client.primary else None
    except Exception:
        return None


def main():
    if len(sys.argv) < 2:
        print("Usage: python writer.py <mongodb_uri>")
        sys.exit(1)

    uri = sys.argv[1]

    try:
        client = MongoClient(uri, serverSelectionTimeoutMS=SERVER_SELECTION_TIMEOUT_MS)
        client.admin.command("ping")
    except ServerSelectionTimeoutError as e:
        print("ServerSelectionTimeoutError:")
        print(e)
        sys.exit(1)

    print(f"[writer] topology_type = {client.topology_description.topology_type_name}")
    print(f"[writer] primary initial = {client.primary}")

    coll = client[DB_NAME][COLL_NAME]

    n_ok = 0
    n_fail = 0
    seq = 0

    print(f"[writer] écriture d'1 doc/s dans {DB_NAME}.{COLL_NAME} — Ctrl+C pour arrêter\n")

    try:
        while True:
            seq += 1
            wall = datetime.now().strftime("%H:%M:%S.%f")[:-3]
            t0 = time.monotonic()
            primary = get_current_primary(client)

            try:
                coll.insert_one({"seq": seq, "ts": datetime.utcnow()})
                elapsed_ms = (time.monotonic() - t0) * 1000
                n_ok += 1
                print(f"[{wall}] seq={seq:5d} OK    primary={primary} ({elapsed_ms:.0f} ms)")

            except NotPrimaryError as e:
                elapsed_ms = (time.monotonic() - t0) * 1000
                n_fail += 1
                print(f"[{wall}] seq={seq:5d} FAIL  primary={primary} "
                      f"NotPrimaryError ({elapsed_ms:.0f} ms) — {e}")

            except PyMongoError as e:
                elapsed_ms = (time.monotonic() - t0) * 1000
                n_fail += 1
                print(f"[{wall}] seq={seq:5d} FAIL  primary={primary} "
                      f"{type(e).__name__} ({elapsed_ms:.0f} ms) — {e}")

            time.sleep(INTERVAL_S)

    except KeyboardInterrupt:
        pass

    real_count = coll.count_documents({})
    print("\n[writer] --- décompte final ---")
    print(f"[writer] tentatives réussies (comptées par le script) : {n_ok}")
    print(f"[writer] tentatives échouées                          : {n_fail}")
    print(f"[writer] documents réellement présents en base        : {real_count}")
    print(f"[writer] écart (script réussi - réellement en base)   : {n_ok - real_count}")


if __name__ == "__main__":
    main()