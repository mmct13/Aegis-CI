<h1>{{ $titre }}</h1>
{{-- attendu: blade-sans-protection --}}
<div>{!! $commentaire !!}</div>
{!! csrf_field() !!}
