using System;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

namespace Nessie
{
    public static class RememberPipeRelay
    {
        // Keep each pipe instance open between requests so the name stays reserved.
        public static async Task ServeAsync(NamedPipeServerStream pipe, int port, CancellationToken stop)
        {
            while (!stop.IsCancellationRequested)
            {
                await pipe.WaitForConnectionAsync(stop).ConfigureAwait(false);
                try
                {
                    using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop);
                    deadline.CancelAfter(TimeSpan.FromSeconds(15));
                    using var upstream = new TcpClient(AddressFamily.InterNetwork);
                    await upstream.ConnectAsync(IPAddress.Loopback, port, deadline.Token).ConfigureAwait(false);
                    using var stream = upstream.GetStream();
                    var send = pipe.CopyToAsync(stream, 16384, deadline.Token);
                    var receive = stream.CopyToAsync(pipe, 16384, deadline.Token);
                    await Task.WhenAny(send, receive).ConfigureAwait(false);
                    deadline.Cancel();
                    await Task.WhenAll(send, receive).ConfigureAwait(false);
                }
                catch (SocketException) { /* The next connection can retry a stopped TLS listener. */ }
                catch (IOException) { /* A peer disconnected. */ }
                catch (OperationCanceledException) when (!stop.IsCancellationRequested) { }
                finally { pipe.Disconnect(); }
            }
        }
    }
}
