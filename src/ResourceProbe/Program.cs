using System.Text.Json;
using ValveResourceFormat;
using ValveResourceFormat.ResourceTypes;

try
{
    if (args is not ["smartprop"])
        throw new ArgumentException("Usage: ResourceProbe smartprop < compiled-resource");
    using var input = Console.OpenStandardInput();
    using var data = new MemoryStream();
    var chunk = new byte[65536];
    for (int count; (count = input.Read(chunk)) != 0;)
    {
        if (data.Length + count > 32 * 1024 * 1024) throw new InvalidDataException("Compiled resource exceeds 32 MiB.");
        data.Write(chunk, 0, count);
    }
    data.Position = 0;
    using var resource = new Resource();
    resource.Read(data);
    if (resource.DataBlock is not BinaryKV3 kv3) throw new InvalidDataException("Expected SmartProp DATA block.");
    var result = SmartPropData.Extract(kv3.Data);
    Console.WriteLine(JsonSerializer.Serialize(result, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
    return 0;
}
catch (Exception ex)
{
    Console.WriteLine(JsonSerializer.Serialize(new { status = "error", code = "RESOURCE_PROBE_FAILED", message = ex.Message }));
    return 1;
}
