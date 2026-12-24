# Vendored desktop helpers

## VirtualDesktopAccessor.dll

Source: <https://github.com/Ciantic/VirtualDesktopAccessor>
License: MIT (see `VirtualDesktopAccessor.LICENSE.txt`)

| File | Upstream release | Use |
| --- | --- | --- |
| `VirtualDesktopAccessor.dll` | `2024-12-16-windows11` | Windows 11 build 26100+ (24H2) |
| `VirtualDesktopAccessor-win11-23h2.dll` | `2024-01-25-windows11` | Windows 11 build 22621+ (22H2/23H2) |
| `VirtualDesktopAccessor-win10.dll` | `2019-windows10` | Windows 10 |

The DLL wraps Explorer's undocumented virtual-desktop COM interfaces. It is
loaded only on Windows; if it is missing or incompatible, virtual-desktop
wallpapers are disabled and the rest of the application keeps working.
