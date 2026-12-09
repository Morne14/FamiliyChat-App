"""Can our own code see your Cync lights? Read-only test.

Asks for your Cync login in this terminal (password is hidden), lists every
device with its on/off state, and changes nothing unless you choose to test
one switch at the end. Nothing is saved to disk.
Uses opencync, an unofficial community library (not from GE/Savant).
"""
import asyncio
import getpass

import aiohttp
from opencync import Auth, Cync
from opencync.exceptions import TwoFactorRequiredError, CyncError


async def main():
    email = input("Cync email: ").strip()
    password = getpass.getpass("Cync password (hidden): ")
    async with aiohttp.ClientSession() as session:
        auth = Auth(session, username=email, password=password)
        try:
            await auth.login()
        except TwoFactorRequiredError:
            code = input("Cync just emailed you a code. Enter it: ").strip()
            await auth.login(code)
        print("\nLogged in. Loading your homes...")
        cync = await Cync.create(auth)
        cync.update_device_states()
        await asyncio.sleep(6)          # give the devices time to report

        devices = cync.get_devices()
        if not devices:
            print("No devices found on this account.")
        for i, d in enumerate(devices, 1):
            state = getattr(d, "is_on", None)
            online = getattr(d, "is_online", None)
            print(f"{i:2}. {d.name:<30} {type(d).__name__:<12} "
                  f"{'ON ' if state else 'off' if state is not None else '?  '}"
                  f"{'' if online in (None, True) else '  (offline)'}")

        pick = input("\nTest one switch? Enter its number, or press Enter to finish: ").strip()
        if pick.isdigit() and 1 <= int(pick) <= len(devices):
            d = devices[int(pick) - 1]
            was = bool(getattr(d, "is_on", False))
            print(f"Turning {d.name} {'off' if was else 'on'} for 3 seconds...")
            await (d.turn_off() if was else d.turn_on())
            await asyncio.sleep(3)
            await (d.turn_on() if was else d.turn_off())
            print("Put back the way it was.")
        await cync.shut_down()


try:
    asyncio.run(main())
except CyncError as e:
    print(f"\nCync refused: {e}")
input("\nDone. Press Enter to close.")
